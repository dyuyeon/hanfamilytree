/**
 * Couple-Aware Hierarchical Family Tree Layout Engine
 *
 * Computes non-overlapping (x, y) coordinates for all people,
 * marriage bars, and orthogonal parent-child genealogical connectors.
 */

export const LAYOUT = {
  NODE_SIZE: 78,        // Square width/height for male, circle diameter for female
  SPOUSE_GAP: 46,       // Horizontal distance between spouses' edges
  SIBLING_GAP: 48,      // Horizontal distance between sibling subtrees
  TREE_GAP: 100,        // Horizontal distance between disconnected family trees
  LEVEL_HEIGHT: 196,    // Vertical distance between generations
  SINGLE_STEM_OFFSET: 46, // Clearance below single-parent label
};

export function computeFamilyLayout(peopleList) {
  if (!peopleList || peopleList.length === 0) {
    return { nodes: [], marriageLines: [], familyConnectors: [], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } };
  }

  const byId = new Map(peopleList.map((p) => [p.id, p]));
  const childrenByParent = new Map();
  for (const p of peopleList) {
    for (const pid of p.parentIds) {
      if (!byId.has(pid)) continue;
      if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
      childrenByParent.get(pid).push(p);
    }
  }

  const sortPeople = (arr) =>
    [...arr].sort((a, b) => {
      const oa = a.siblingOrder != null && Number.isFinite(a.siblingOrder) ? a.siblingOrder : Infinity;
      const ob = b.siblingOrder != null && Number.isFinite(b.siblingOrder) ? b.siblingOrder : Infinity;
      if (oa !== ob) return oa - ob;

      const ya = parseInt(a.birthYear, 10);
      const yb = parseInt(b.birthYear, 10);
      if (!Number.isNaN(ya) && !Number.isNaN(yb) && ya !== yb) return ya - yb;
      return a.id.localeCompare(b.id);
    });

  // Identify roots: people with no parents whose spouses also have no parents (or are not already attached to a parented spouse)
  const visited = new Set();

  function buildUnit(primaryId) {
    if (visited.has(primaryId)) return null;
    const primary = byId.get(primaryId);
    if (!primary) return null;

    visited.add(primaryId);

    // Attach unvisited spouses who do not have parents of their own (or if primary has no parents, attach unvisited spouses)
    const spouses = [];
    for (const sid of primary.spouseIds) {
      const sp = byId.get(sid);
      if (!sp || visited.has(sid)) continue;
      // If spouse has parents in the tree and primary also has parents, let spouse be placed under their own parents
      if (sp.parentIds.length > 0 && primary.parentIds.length > 0) continue;
      visited.add(sid);
      spouses.push(sp);
    }

    // Order members in unit: if male + female couple, gently keep primary on left (or male left if root)
    const members = [primary, ...spouses];
    const memberIds = new Set(members.map((m) => m.id));

    // Collect children belonging to any member of this unit
    const childSet = new Map();
    for (const m of members) {
      const kids = childrenByParent.get(m.id) || [];
      for (const kid of kids) {
        if (!visited.has(kid.id) && !memberIds.has(kid.id)) {
          childSet.set(kid.id, kid);
        }
      }
    }

    const sortedKids = sortPeople(Array.from(childSet.values()));
    const childUnits = [];
    for (const kid of sortedKids) {
      if (visited.has(kid.id)) continue;
      const cu = buildUnit(kid.id);
      if (cu) childUnits.push(cu);
    }

    return {
      members,
      childUnits,
      ownWidth: 0,
      subtreeWidth: 0,
      centerX: 0,
      y: 0,
    };
  }

  // Pass 1: Choose true top-level roots (no parents, and no spouse with parents)
  const candidates = sortPeople(peopleList);
  const rootUnits = [];

  for (const p of candidates) {
    if (visited.has(p.id)) continue;
    const hasParents = p.parentIds.some((pid) => byId.has(pid));
    if (hasParents) continue;

    const spouseHasParents = p.spouseIds.some((sid) => {
      const sp = byId.get(sid);
      return sp && sp.parentIds.some((pid) => byId.has(pid));
    });
    if (spouseHasParents) continue;

    const unit = buildUnit(p.id);
    if (unit) rootUnits.push(unit);
  }

  // Pass 2: Catch any remaining unvisited people (e.g., cycles or married-in roots)
  for (const p of candidates) {
    if (visited.has(p.id)) continue;
    const unit = buildUnit(p.id);
    if (unit) rootUnits.push(unit);
  }

  // Bottom-up width calculation
  function measureUnit(unit) {
    const count = unit.members.length;
    unit.ownWidth = count * LAYOUT.NODE_SIZE + Math.max(0, count - 1) * LAYOUT.SPOUSE_GAP;

    if (unit.childUnits.length === 0) {
      unit.subtreeWidth = unit.ownWidth;
      return unit.subtreeWidth;
    }

    let kidsWidth = 0;
    for (let i = 0; i < unit.childUnits.length; i += 1) {
      kidsWidth += measureUnit(unit.childUnits[i]);
      if (i > 0) kidsWidth += LAYOUT.SIBLING_GAP;
    }

    unit.subtreeWidth = Math.max(unit.ownWidth, kidsWidth);
    return unit.subtreeWidth;
  }

  for (const r of rootUnits) {
    measureUnit(r);
  }

  // Top-down coordinate placement
  const nodes = [];
  const nodePosById = new Map();
  const marriageLines = [];
  const familyConnectors = [];

  function placeUnit(unit, leftX, depth) {
    const y = depth * LAYOUT.LEVEL_HEIGHT;
    const centerX = leftX + unit.subtreeWidth / 2;
    unit.centerX = centerX;
    unit.y = y;

    const membersStartX = centerX - unit.ownWidth / 2 + LAYOUT.NODE_SIZE / 2;
    const memberCoords = [];

    unit.members.forEach((person, idx) => {
      const x = membersStartX + idx * (LAYOUT.NODE_SIZE + LAYOUT.SPOUSE_GAP);
      const node = { person, x, y, depth };
      nodes.push(node);
      nodePosById.set(person.id, node);
      memberCoords.push(node);
    });

    // Marriage lines between consecutive spouses in this unit
    for (let i = 0; i < memberCoords.length - 1; i += 1) {
      const a = memberCoords[i];
      const b = memberCoords[i + 1];
      marriageLines.push({
        x1: a.x + LAYOUT.NODE_SIZE / 2,
        y1: a.y,
        x2: b.x - LAYOUT.NODE_SIZE / 2,
        y2: b.y,
        fromId: a.person.id,
        toId: b.person.id,
      });
    }

    if (unit.childUnits.length > 0) {
      let kidsTotalWidth = 0;
      for (let i = 0; i < unit.childUnits.length; i += 1) {
        kidsTotalWidth += unit.childUnits[i].subtreeWidth;
        if (i > 0) kidsTotalWidth += LAYOUT.SIBLING_GAP;
      }

      let cursorX = centerX - kidsTotalWidth / 2;
      const childAnchorXs = [];

      for (const cu of unit.childUnits) {
        placeUnit(cu, cursorX, depth + 1);
        // Primary member of the child unit is the actual biological/adopted child
        const primaryChildNode = nodePosById.get(cu.members[0].id);
        if (primaryChildNode) {
          childAnchorXs.push(primaryChildNode.x);
        }
        cursorX += cu.subtreeWidth + LAYOUT.SIBLING_GAP;
      }

      if (childAnchorXs.length > 0) {
        // Parent stem anchor: midpoint of first marriage bar if couple, else below single parent label
        let stemX = memberCoords[0].x;
        let stemStartY = y + LAYOUT.NODE_SIZE / 2 + LAYOUT.SINGLE_STEM_OFFSET;

        if (memberCoords.length >= 2) {
          stemX = (memberCoords[0].x + memberCoords[1].x) / 2;
          stemStartY = y;
        }

        const childTopY = (depth + 1) * LAYOUT.LEVEL_HEIGHT - LAYOUT.NODE_SIZE / 2;
        const railY = y + LAYOUT.NODE_SIZE / 2 + 78;

        familyConnectors.push({
          stemX,
          stemStartY,
          railY,
          childTopY,
          childXs: childAnchorXs,
        });
      }
    }
  }

  let currentX = 0;
  for (let i = 0; i < rootUnits.length; i += 1) {
    placeUnit(rootUnits[i], currentX, 0);
    currentX += rootUnits[i].subtreeWidth + LAYOUT.TREE_GAP;
  }

  // Compute bounding box
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    minX = Math.min(minX, n.x - LAYOUT.NODE_SIZE / 2 - 20);
    maxX = Math.max(maxX, n.x + LAYOUT.NODE_SIZE / 2 + 20);
    minY = Math.min(minY, n.y - LAYOUT.NODE_SIZE / 2 - 20);
    maxY = Math.max(maxY, n.y + LAYOUT.NODE_SIZE / 2 + 56);
  }

  if (!Number.isFinite(minX)) {
    minX = 0; minY = 0; maxX = 0; maxY = 0;
  }

  return {
    nodes,
    marriageLines,
    familyConnectors,
    bounds: { minX, minY, maxX, maxY },
  };
}

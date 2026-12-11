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
  LEVEL_HEIGHT: 236,    // Vertical distance between generations (room for 2-line kinship + house button)
  SINGLE_STEM_OFFSET: 66, // Clearance below 2-line label
};

const COMPOUND_SURNAMES = ['남궁', '제갈', '선우', '독고', '황보', '사공', '서문', '소봉', '어금', '장곡'];

export function getSurname(name) {
  const trimmed = (name || '').trim();
  if (!trimmed) return '가족';
  for (const cs of COMPOUND_SURNAMES) {
    if (trimmed.startsWith(cs)) return cs;
  }
  // Korean Hangul name: first character is surname
  if (/^[가-힣]/.test(trimmed)) {
    return trimmed[0];
  }
  const parts = trimmed.split(/\s+/);
  return parts[parts.length - 1];
}

/**
 * Returns true if the person has natal family (parents or siblings) outside their spouse's line.
 */
export function hasNatalFamily(peopleList, personId) {
  const byId = new Map(peopleList.map((p) => [p.id, p]));
  const p = byId.get(personId);
  if (!p) return false;
  return p.parentIds.some((pid) => byId.has(pid));
}

export function getClanLabel(name) {
  const surname = getSurname(name);
  if (/^[가-힣]+$/.test(surname)) {
    return `${surname}씨 가문`;
  }
  return `${surname} 가문`;
}

/**
 * Build a clan-focused subgraph for a focal spouse person:
 * - Walks UP from focalPerson to their natal ancestors (if any)
 * - Walks DOWN from those ancestors to include natal siblings/family,
 *   focalPerson + their spouse(s), and all descendant families formed below them
 * - Does NOT pull in the spouse's parents/ancestors from the other clan.
 */
export function buildClanSubgraph(peopleList, focalPersonId) {
  const byId = new Map(peopleList.map((p) => [p.id, p]));
  const focal = byId.get(focalPersonId);
  if (!focal) return peopleList;

  const childrenByParent = new Map();
  for (const p of peopleList) {
    for (const pid of p.parentIds) {
      if (!byId.has(pid)) continue;
      if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
      childrenByParent.get(pid).push(p);
    }
  }

  // 1. Walk UP from focal person to collect natal ancestors & top roots
  const natalAncestors = new Set([focal.id]);
  const topRoots = new Set();
  const upQueue = [focal.id];

  while (upQueue.length > 0) {
    const currId = upQueue.shift();
    const curr = byId.get(currId);
    if (!curr) continue;
    const validParents = curr.parentIds.filter((pid) => byId.has(pid));
    if (validParents.length === 0) {
      topRoots.add(curr.id);
    } else {
      for (const pid of validParents) {
        if (!natalAncestors.has(pid)) {
          natalAncestors.add(pid);
          upQueue.push(pid);
        }
      }
    }
  }

  // 2. Walk DOWN from topRoots to collect the natal clan, stopping at focal's spouse level
  const includedIds = new Set();
  const marriedInSpouseIds = new Set();
  const downVisited = new Set();

  function collectDown(personId) {
    if (downVisited.has(personId)) return;
    downVisited.add(personId);
    const p = byId.get(personId);
    if (!p) return;

    includedIds.add(p.id);

    // Include spouses of this clan member and collect children of both p and p's spouses
    const coupleKids = new Map();
    for (const kid of childrenByParent.get(p.id) || []) {
      coupleKids.set(kid.id, kid);
    }

    for (const sid of p.spouseIds) {
      if (!byId.has(sid)) continue;
      includedIds.add(sid);
      if (!natalAncestors.has(sid) && !downVisited.has(sid)) {
        marriedInSpouseIds.add(sid);
      }
      for (const kid of childrenByParent.get(sid) || []) {
        coupleKids.set(kid.id, kid);
      }
    }

    // Collect all children and descendant families below this couple
    for (const kid of coupleKids.values()) {
      collectDown(kid.id);
    }
  }

  for (const rootId of topRoots) {
    collectDown(rootId);
  }

  // 3. Project sanitized copies for layout:
  //    - Strip parentIds on married-in spouses so they attach cleanly beside their clan spouse
  //    - Filter spouseIds/parentIds to includedIds only
  const projected = [];
  for (const id of includedIds) {
    const orig = byId.get(id);
    if (!orig) continue;
    const isMarriedIn = marriedInSpouseIds.has(id);
    projected.push({
      ...orig,
      parentIds: isMarriedIn ? [] : orig.parentIds.filter((pid) => includedIds.has(pid)),
      spouseIds: orig.spouseIds.filter((sid) => includedIds.has(sid)),
    });
  }

  return projected;
}

/**
 * Build the main family view anchored on homePersonId:
 * - Shows homePersonId's full clan (ancestors, siblings, spouses, all descendants)
 * - Keeps married-in spouses aligned beside their partners even after parents are added in their natal clan
 * - Also includes any completely disconnected standalone trees (e.g. newly added "+ 새 인물")
 */
export function buildMainViewPeople(peopleList, homePersonId) {
  if (!peopleList || peopleList.length === 0) return [];
  const byId = new Map(peopleList.map((p) => [p.id, p]));
  const anchorId = homePersonId && byId.has(homePersonId) ? homePersonId : peopleList[0].id;

  const mainProjected = buildClanSubgraph(peopleList, anchorId);
  const mainIds = new Set(mainProjected.map((p) => p.id));

  // Find connected component of anchorId across all edges (parent, child, spouse)
  const adj = new Map();
  const addEdge = (a, b) => {
    if (!byId.has(a) || !byId.has(b)) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  };
  for (const p of peopleList) {
    for (const pid of p.parentIds) addEdge(p.id, pid);
    for (const sid of p.spouseIds) addEdge(p.id, sid);
  }

  const anchorComponent = new Set([anchorId]);
  const q = [anchorId];
  while (q.length > 0) {
    const curr = q.shift();
    const neighbors = adj.get(curr);
    if (!neighbors) continue;
    for (const nb of neighbors) {
      if (!anchorComponent.has(nb)) {
        anchorComponent.add(nb);
        q.push(nb);
      }
    }
  }

  // Append completely disconnected standalone people/trees (not in-law ancestors of anchorComponent)
  for (const p of peopleList) {
    if (!anchorComponent.has(p.id) && !mainIds.has(p.id)) {
      mainProjected.push({
        ...p,
        parentIds: p.parentIds.filter((pid) => !anchorComponent.has(pid) && byId.has(pid)),
        spouseIds: p.spouseIds.filter((sid) => !anchorComponent.has(sid) && byId.has(sid)),
      });
    }
  }

  return mainProjected;
}

export function computeFamilyLayout(peopleList, options = {}) {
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

    // Attach unvisited spouses right beside primary
    const spouses = [];
    for (const sid of primary.spouseIds) {
      const sp = byId.get(sid);
      if (!sp || visited.has(sid)) continue;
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

  // Helper: check if a root candidate is an in-law clan root whose descendants connect into an already-visited spouse
  const isInLawClanOfVisited = (rootId) => {
    const seen = new Set([rootId]);
    const queue = [rootId];
    while (queue.length > 0) {
      const curr = queue.shift();
      const kids = childrenByParent.get(curr) || [];
      for (const kid of kids) {
        if (visited.has(kid.id)) return true;
        if (!seen.has(kid.id)) {
          seen.add(kid.id);
          queue.push(kid.id);
        }
      }
    }
    return false;
  };

  // Pass 1: Choose true top-level roots (no parents, and no spouse with parents)
  // Prefer roots with largest descendant count / earliest ID so the main family tree is placed first
  const candidates = sortPeople(peopleList);
  const rootUnits = [];

  // If a focalPersonId is specified and is a root itself, prioritize it as primary so its spouse is placed as idx >= 1
  const { focalPersonId = null, hideInLawClans = true } = options;
  if (focalPersonId && byId.has(focalPersonId)) {
    const focal = byId.get(focalPersonId);
    const focalHasParents = focal.parentIds.some((pid) => byId.has(pid));
    if (!focalHasParents) {
      const unit = buildUnit(focal.id);
      if (unit) rootUnits.push(unit);
    }
  }

  for (const p of candidates) {
    if (visited.has(p.id)) continue;
    const hasParents = p.parentIds.some((pid) => byId.has(pid));
    if (hasParents) continue;

    const spouseHasParents = p.spouseIds.some((sid) => {
      const sp = byId.get(sid);
      return sp && sp.parentIds.some((pid) => byId.has(pid));
    });
    if (spouseHasParents) continue;

    // Skip in-law clan ancestors (e.g. a married-in spouse's parents) in the main view;
    // they are viewed by clicking that spouse's house button.
    if (hideInLawClans && rootUnits.length > 0 && isInLawClanOfVisited(p.id)) {
      continue;
    }

    const unit = buildUnit(p.id);
    if (unit) rootUnits.push(unit);
  }

  // Pass 2: Catch any remaining unvisited people (excluding in-law clan members when hideInLawClans is true)
  if (!hideInLawClans) {
    for (const p of candidates) {
      if (visited.has(p.id)) continue;
      const unit = buildUnit(p.id);
      if (unit) rootUnits.push(unit);
    }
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
      const isSpouseNode = idx >= 1;
      const node = { person, x, y, depth, isSpouseNode };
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
        const railY = y + LAYOUT.NODE_SIZE / 2 + 114;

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
    maxY = Math.max(maxY, n.y + LAYOUT.NODE_SIZE / 2 + (n.isSpouseNode ? 98 : 68));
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

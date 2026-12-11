/**
 * Korean Kinship (가족 호칭) Resolver & Unknown-Person Clue Generator
 *
 * Computes Korean family titles relative to a chosen focal person ("나")
 * using the relational graph (parentIds, spouseIds, gender, siblingOrder, birthYear).
 */

function compareBirthOrder(a, b) {
  const oa = a.siblingOrder != null && Number.isFinite(a.siblingOrder) ? a.siblingOrder : Infinity;
  const ob = b.siblingOrder != null && Number.isFinite(b.siblingOrder) ? b.siblingOrder : Infinity;
  if (oa !== ob) return oa - ob;

  const ya = parseInt(a.birthYear, 10);
  const yb = parseInt(b.birthYear, 10);
  if (!Number.isNaN(ya) && !Number.isNaN(yb) && ya !== yb) return ya - yb;

  return 0; // unknown relative age
}

function isOlderSibling(target, base) {
  const cmp = compareBirthOrder(target, base);
  if (cmp < 0) return true;
  if (cmp > 0) return false;
  return null; // unknown
}

function siblingTitle(base, target) {
  const older = isOlderSibling(target, base);
  const isBaseMale = base.gender === 'M';
  const isTargetMale = target.gender === 'M';

  if (older === true) {
    if (isBaseMale) return isTargetMale ? '형' : '누나';
    return isTargetMale ? '오빠' : '언니';
  }
  if (older === false) {
    return isTargetMale ? '남동생' : '여동생';
  }
  return isTargetMale ? '형제' : '자매';
}

function siblingSpouseTitle(base, sibling, spouse) {
  const older = isOlderSibling(sibling, base);
  const isBaseMale = base.gender === 'M';
  const isSibMale = sibling.gender === 'M';

  if (isBaseMale) {
    if (isSibMale) {
      if (older === true) return '형수';
      if (older === false) return '제수';
      return '형수/제수';
    }
    if (older === true) return '매형';
    if (older === false) return '매제';
    return '매형/매제';
  } else {
    if (isSibMale) return '올케';
    if (older === true) return '형부';
    if (older === false) return '제부';
    return '형부/제부';
  }
}

/**
 * Find shortest path from rootId to all reachable nodes via blood & marriage edges.
 * Edge types: 'parent' (up), 'child' (down), 'spouse' (marriage)
 */
function buildGraphMaps(peopleList) {
  const byId = new Map(peopleList.map((p) => [p.id, p]));
  const childrenByParent = new Map();
  for (const p of peopleList) {
    for (const pid of p.parentIds) {
      if (!byId.has(pid)) continue;
      if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
      childrenByParent.get(pid).push(p);
    }
  }
  return { byId, childrenByParent };
}

function findShortestBloodPath(fromId, toId, byId, childrenByParent) {
  // BFS using only 'parent' and 'child' edges (bloodline)
  // Returns { up: number, down: number, nodes: Person[] } or null
  if (fromId === toId) return { up: 0, down: 0, nodes: [byId.get(fromId)] };

  const visited = new Set([fromId]);
  // Track state: can go up, then down (never down then up to avoid weird detour through child's other parent)
  const queue = [{ id: fromId, up: 0, down: 0, path: [fromId] }];

  while (queue.length > 0) {
    const curr = queue.shift();
    const p = byId.get(curr.id);
    if (!p) continue;

    // Can go UP only if we haven't gone down yet
    if (curr.down === 0) {
      for (const pid of p.parentIds) {
        if (!byId.has(pid) || visited.has(pid)) continue;
        const nextPath = [...curr.path, pid];
        if (pid === toId) {
          return { up: curr.up + 1, down: 0, nodes: nextPath.map((id) => byId.get(id)) };
        }
        visited.add(pid);
        queue.push({ id: pid, up: curr.up + 1, down: 0, path: nextPath });
      }
    }

    // Can always go DOWN
    const kids = childrenByParent.get(curr.id) || [];
    for (const kid of kids) {
      if (visited.has(kid.id)) continue;
      const nextPath = [...curr.path, kid.id];
      if (kid.id === toId) {
        return { up: curr.up, down: curr.down + 1, nodes: nextPath.map((id) => byId.get(id)) };
      }
      visited.add(kid.id);
      queue.push({ id: kid.id, up: curr.up, down: curr.down + 1, path: nextPath });
    }
  }

  return null;
}

function resolveBloodKinship(base, target, blood) {
  const { up, down, nodes } = blood;
  const isTargetMale = target.gender === 'M';

  if (up === 0 && down === 0) return '나';

  // Direct ancestors (직계 존속)
  if (down === 0) {
    if (up === 1) return isTargetMale ? '아버지' : '어머니';
    const firstParent = nodes[1];
    const isMaternal = firstParent && firstParent.gender === 'F';
    if (up === 2) {
      if (isMaternal) return isTargetMale ? '외할아버지' : '외할머니';
      return isTargetMale ? '할아버지' : '할머니';
    }
    if (up === 3) {
      if (isMaternal) return isTargetMale ? '외증조할아버지' : '외증조할머니';
      return isTargetMale ? '증조할아버지' : '증조할머니';
    }
    if (up === 4) return isTargetMale ? '고조할아버지' : '고조할머니';
    return `${up}대조`;
  }

  // Direct descendants (직계 비속)
  if (up === 0) {
    if (down === 1) return isTargetMale ? '아들' : '딸';
    const firstChild = nodes[1];
    const isDaughterLine = firstChild && firstChild.gender === 'F';
    if (down === 2) {
      if (isDaughterLine) return isTargetMale ? '외손자' : '외손녀';
      return isTargetMale ? '손자' : '손녀';
    }
    if (down === 3) return isTargetMale ? '증손자' : '증손녀';
    if (down === 4) return isTargetMale ? '고손자' : '고손녀';
    return `${down}대손`;
  }

  // Siblings (up=1, down=1)
  if (up === 1 && down === 1) {
    return siblingTitle(base, target);
  }

  // Nephew / Niece (up=1, down=2)
  if (up === 1 && down === 2) {
    return '조카';
  }

  // Grand-nephew / Grand-niece (up=1, down=3)
  if (up === 1 && down === 3) {
    return '조카손주';
  }

  // Uncles / Aunts (up=2, down=1)
  if (up === 2 && down === 1) {
    const parent = nodes[1];
    const isMaternal = parent && parent.gender === 'F';
    if (isMaternal) {
      return isTargetMale ? '외삼촌' : '이모';
    }
    if (!isTargetMale) return '고모';
    const older = isOlderSibling(target, parent);
    if (older === true) return '큰아버지';
    if (older === false) return '작은아버지';
    return '삼촌';
  }

  // First cousins (up=2, down=2)
  if (up === 2 && down === 2) {
    const parent = nodes[1];
    const parentSib = nodes[3];
    const isMaternal = parent && parent.gender === 'F';
    if (isMaternal) {
      return parentSib && parentSib.gender === 'F' ? '이종사촌' : '외사촌';
    }
    if (parentSib && parentSib.gender === 'F') return '고종사촌';
    return '사촌';
  }

  // Great-uncle / Great-aunt (up=3, down=1)
  if (up === 3 && down === 1) {
    const gp = nodes[2];
    const isMaternal = nodes[1] && nodes[1].gender === 'F';
    if (isMaternal) return isTargetMale ? '외종조부' : '외대고모';
    if (!isTargetMale) return '대고모';
    const older = isOlderSibling(target, gp);
    if (older === true) return '큰할아버지';
    if (older === false) return '작은할아버지';
    return '종조부';
  }

  // 5촌 당숙 / 5촌 조카
  const chon = up + down;
  if (up === 3 && down === 2) return isTargetMale ? '당숙(5촌)' : '당고모(5촌)';
  if (up === 2 && down === 3) return '5촌 조카';
  if (up === 3 && down === 3) return '육촌';

  return `${chon}촌`;
}

function resolveSpouseOfBlood(base, bloodRel, blood, spouse) {
  const { up, down, nodes } = blood;
  const isSpouseMale = spouse.gender === 'M';

  // Direct ancestor's spouse (handles cases where only 1 parent is listed in parentIds)
  if (down === 0) {
    if (up === 1) return isSpouseMale ? '아버지' : '어머니';
    const isMaternal = nodes[1] && nodes[1].gender === 'F';
    if (up === 2) {
      if (isMaternal) return isSpouseMale ? '외할아버지' : '외할머니';
      return isSpouseMale ? '할아버지' : '할머니';
    }
    if (up === 3) {
      if (isMaternal) return isSpouseMale ? '외증조할아버지' : '외증조할머니';
      return isSpouseMale ? '증조할아버지' : '증조할머니';
    }
    if (up === 4) return isSpouseMale ? '고조할아버지' : '고조할머니';
  }

  // Child's spouse
  if (up === 0 && down === 1) return isSpouseMale ? '사위' : '며느리';
  if (up === 0 && down === 2) return isSpouseMale ? '손서' : '손부';

  // Sibling's spouse
  if (up === 1 && down === 1) {
    return siblingSpouseTitle(base, bloodRel, spouse);
  }

  // Nephew/Niece's spouse
  if (up === 1 && down === 2) return isSpouseMale ? '조카사위' : '조카며느리';

  // Uncle/Aunt's spouse
  if (up === 2 && down === 1) {
    const parent = nodes[1];
    const isMaternal = parent && parent.gender === 'F';
    if (isMaternal) {
      return bloodRel.gender === 'M' ? '외숙모' : '이모부';
    }
    if (bloodRel.gender === 'F') return '고모부';
    const older = isOlderSibling(bloodRel, parent);
    if (older === true) return '큰어머니';
    if (older === false) return '작은어머니';
    return '숙모';
  }

  // Cousin's spouse
  if (up === 2 && down === 2) return `${resolveBloodKinship(base, bloodRel, blood)} 배우자`;

  // Great-uncle/aunt spouse
  if (up === 3 && down === 1) {
    return bloodRel.gender === 'M' ? '종조모' : '대고모부';
  }

  const baseTitle = resolveBloodKinship(base, bloodRel, blood);
  return `${baseTitle} 배우자`;
}

function resolveInLawFromSpouse(base, spouse, target, bloodFromSpouse) {
  const { up, down } = bloodFromSpouse;
  const isBaseMale = base.gender === 'M'; // true = 처가, false = 시가
  const isTargetMale = target.gender === 'M';

  // Spouse's parents
  if (up === 1 && down === 0) {
    if (isBaseMale) return isTargetMale ? '장인어른' : '장모님';
    return isTargetMale ? '시아버지' : '시어머니';
  }

  // Spouse's grandparents
  if (up === 2 && down === 0) {
    if (isBaseMale) return isTargetMale ? '처조부' : '처조모';
    return isTargetMale ? '시할아버지' : '시할머니';
  }

  // Spouse's siblings
  if (up === 1 && down === 1) {
    const older = isOlderSibling(target, spouse);
    if (isBaseMale) {
      if (isTargetMale) return '처남';
      if (older === true) return '처형';
      if (older === false) return '처제';
      return '처형/처제';
    } else {
      if (isTargetMale) {
        if (older === true) return '아주버님';
        if (older === false) return '도련님';
        return '시숙/도련님';
      }
      if (older === true) return '형님(시누이)';
      if (older === false) return '아가씨';
      return '시누이';
    }
  }

  // Spouse's nephew/niece
  if (up === 1 && down === 2) {
    return isBaseMale ? '처조카' : '시조카';
  }

  const raw = resolveBloodKinship(spouse, target, bloodFromSpouse);
  return isBaseMale ? `처가 ${raw}` : `시가 ${raw}`;
}

function resolveSpouseOfInLaw(base, spouse, inLawRel, bloodFromSpouse, target) {
  const { up, down } = bloodFromSpouse;
  const isBaseMale = base.gender === 'M';

  // Spouse's sibling's spouse
  if (up === 1 && down === 1) {
    const older = isOlderSibling(inLawRel, spouse);
    if (isBaseMale) {
      return inLawRel.gender === 'M' ? '처남댁' : '동서';
    } else {
      if (inLawRel.gender === 'M') {
        if (older === true) return '형님(동서)';
        return '동서';
      }
      return older === true ? '아주버님' : '서방님';
    }
  }

  const title = resolveInLawFromSpouse(base, spouse, inLawRel, bloodFromSpouse);
  return `${title} 배우자`;
}

/**
 * Compute a Map<personId, { title: string, chon: string }> for every person relative to rootId.
 */
export function computeKinshipMap(peopleList, rootId) {
  const result = new Map();
  if (!rootId || !peopleList || peopleList.length === 0) return result;

  const { byId, childrenByParent } = buildGraphMaps(peopleList);
  const base = byId.get(rootId);
  if (!base) return result;

  result.set(base.id, { title: '나', chon: '기준' });

  // 1. Direct spouses of base (부부는 0촌)
  for (const sid of base.spouseIds) {
    const sp = byId.get(sid);
    if (sp) {
      result.set(sp.id, { title: sp.gender === 'M' ? '남편' : '아내', chon: '0촌' });
    }
  }

  // 2. Blood relatives of base
  const bloodPaths = new Map();
  for (const p of peopleList) {
    if (p.id === base.id || result.has(p.id)) continue;
    const blood = findShortestBloodPath(base.id, p.id, byId, childrenByParent);
    if (blood) {
      bloodPaths.set(p.id, blood);
      result.set(p.id, {
        title: resolveBloodKinship(base, p, blood),
        chon: `${blood.up + blood.down}촌`,
      });
    }
  }

  // 3. Spouses of blood relatives
  for (const [bloodId, blood] of bloodPaths.entries()) {
    const rel = byId.get(bloodId);
    if (!rel) continue;
    for (const sid of rel.spouseIds) {
      if (result.has(sid)) continue;
      const sp = byId.get(sid);
      if (sp) {
        result.set(sid, {
          title: resolveSpouseOfBlood(base, rel, blood, sp),
          chon: `${blood.up + blood.down}촌`,
        });
      }
    }
  }

  // 4. Spouse's family (처가 / 시가)
  for (const sid of base.spouseIds) {
    const sp = byId.get(sid);
    if (!sp) continue;

    const spBloodPaths = new Map();
    for (const p of peopleList) {
      if (result.has(p.id)) continue;
      const b = findShortestBloodPath(sp.id, p.id, byId, childrenByParent);
      if (b) {
        spBloodPaths.set(p.id, b);
        result.set(p.id, {
          title: resolveInLawFromSpouse(base, sp, p, b),
          chon: `${b.up + b.down}촌`,
        });
      }
    }

    for (const [inLawId, b] of spBloodPaths.entries()) {
      const inLawRel = byId.get(inLawId);
      if (!inLawRel) continue;
      for (const sp2Id of inLawRel.spouseIds) {
        if (result.has(sp2Id)) continue;
        const sp2 = byId.get(sp2Id);
        if (sp2) {
          result.set(sp2Id, {
            title: resolveSpouseOfInLaw(base, sp, inLawRel, b, sp2),
            chon: `${b.up + b.down}촌`,
          });
        }
      }
    }
  }

  // 5. Parents of child's spouse (사돈)
  const myChildren = childrenByParent.get(base.id) || [];
  for (const child of myChildren) {
    for (const cSpouseId of child.spouseIds) {
      const cSpouse = byId.get(cSpouseId);
      if (!cSpouse) continue;
      for (const sadonId of cSpouse.parentIds) {
        if (!result.has(sadonId) && byId.has(sadonId)) {
          result.set(sadonId, { title: '사돈', chon: '인척' });
        }
      }
    }
  }

  return result;
}

/**
 * Generate a human-readable clue for an unnamed person using the nearest known-name relative(s).
 */
export function buildUnknownPersonClue(peopleList, unknownId) {
  const { byId, childrenByParent } = buildGraphMaps(peopleList);
  const target = byId.get(unknownId);
  if (!target) return '';

  const hasName = (p) => Boolean(p && (p.name || '').trim());

  // 1-hop direct checks (cleanest clues first)
  // A. Known spouse
  for (const sid of target.spouseIds) {
    const sp = byId.get(sid);
    if (hasName(sp)) {
      return `${sp.name}의 배우자`;
    }
  }

  // B. Known parent(s)
  const knownParents = target.parentIds.map((pid) => byId.get(pid)).filter(hasName);
  if (knownParents.length > 0) {
    const parentLabel = knownParents.map((p) => p.name).join('·');
    const orderText = target.siblingOrder ? ` (${target.siblingOrder}째)` : '';
    return `${parentLabel}의 ${target.gender === 'M' ? '아들' : '딸'}${orderText}`;
  }

  // C. Known child(ren)
  const knownKids = (childrenByParent.get(target.id) || []).filter(hasName);
  if (knownKids.length > 0) {
    return `${knownKids[0].name}의 ${target.gender === 'M' ? '아버지' : '어머니'}`;
  }

  // D. Known sibling(s)
  if (target.parentIds.length > 0) {
    const parentSet = new Set(target.parentIds);
    const knownSib = peopleList.find(
      (p) => p.id !== target.id && hasName(p) && p.parentIds.some((pid) => parentSet.has(pid))
    );
    if (knownSib) {
      return `${knownSib.name}의 ${siblingTitle(knownSib, target)}`;
    }
  }

  // 2+ hops BFS to nearest known-name person
  const visited = new Set([target.id]);
  const queue = [{ id: target.id, dist: 0 }];
  while (queue.length > 0) {
    const curr = queue.shift();
    if (curr.dist > 0) {
      const p = byId.get(curr.id);
      if (hasName(p)) {
        const kinship = computeKinshipMap(peopleList, p.id);
        const relEntry = kinship.get(target.id);
        return relEntry?.title ? `${p.name}의 ${relEntry.title}` : `${p.name} 측 가족`;
      }
    }
    const p = byId.get(curr.id);
    if (!p) continue;
    const neighbors = [
      ...p.spouseIds,
      ...p.parentIds,
      ...(childrenByParent.get(p.id) || []).map((k) => k.id),
    ];
    for (const nid of neighbors) {
      if (!visited.has(nid) && byId.has(nid)) {
        visited.add(nid);
        queue.push({ id: nid, dist: curr.dist + 1 });
      }
    }
  }

  return '연결된 가족 없음';
}

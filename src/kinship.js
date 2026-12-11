/**
 * Korean Kinship (가족 호칭) Resolver & Unknown-Person Clue Generator
 *
 * Implements the user's exact Korean family title specification relative to
 * a chosen focal person ("나") using (parentIds, spouseIds, gender, siblingOrder, birthYear).
 */

function compareBirthOrder(a, b) {
  const sharesParent =
    Array.isArray(a.parentIds) &&
    Array.isArray(b.parentIds) &&
    a.parentIds.length > 0 &&
    a.parentIds.some((pid) => b.parentIds.includes(pid));

  if (sharesParent) {
    const oa = a.siblingOrder != null && Number.isFinite(a.siblingOrder) ? a.siblingOrder : Infinity;
    const ob = b.siblingOrder != null && Number.isFinite(b.siblingOrder) ? b.siblingOrder : Infinity;
    if (oa !== ob) return oa - ob;
  }

  const ya = parseInt(a.birthYear, 10);
  const yb = parseInt(b.birthYear, 10);
  if (!Number.isNaN(ya) && !Number.isNaN(yb) && ya !== yb) return ya - yb;

  return 0; // unknown relative age
}

function isOlderSibling(target, base) {
  const cmp = compareBirthOrder(target, base);
  if (cmp < 0) return true;
  if (cmp > 0) return false;
  return null;
}

function getKoreanSurname(person) {
  const name = (person?.name || '').trim();
  if (!name) return '';
  const compounds = ['남궁', '제갈', '선우', '독고', '황보', '사공', '서문', '소봉', '어금', '장곡'];
  for (const cs of compounds) {
    if (name.startsWith(cs)) return cs;
  }
  if (/^[가-힣]/.test(name)) return name[0];
  return '';
}

function formatSeobang(person, fallback) {
  const surname = getKoreanSurname(person);
  return surname ? `${surname}서방` : fallback;
}

function isMarried(person) {
  return Boolean(person && Array.isArray(person.spouseIds) && person.spouseIds.length > 0);
}

function cousinOrSixTitle(prefix, base, target) {
  const older = isOlderSibling(target, base);
  const isBaseMale = base.gender === 'M';
  const isTargetMale = target.gender === 'M';

  if (older === true) {
    if (isBaseMale) return `${prefix}${isTargetMale ? '형' : '누나'}`;
    return `${prefix}${isTargetMale ? '오빠' : '언니'}`;
  }
  if (older === false) {
    return `${prefix}${isTargetMale ? '남동생' : '여동생'}`;
  }
  if (isBaseMale) {
    return `${prefix}${isTargetMale ? '형/남동생' : '누나/여동생'}`;
  }
  return `${prefix}${isTargetMale ? '오빠/남동생' : '언니/여동생'}`;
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
      if (older === true) return { title: '형수님', alt: '형수님, 아주머님, 아주머니' };
      if (older === false) return { title: '제수씨', alt: '제수씨, 계수씨' };
      return { title: '형수님/제수씨', alt: '형수님, 제수씨, 계수씨' };
    }
    if (older === true) return { title: '매형', alt: '매형, 자부, 매부' };
    if (older === false) {
      return { title: formatSeobang(spouse, '매제'), alt: '~서방, 매부, 매제' };
    }
    return { title: formatSeobang(spouse, '매형/매제'), alt: '매형, 매제, 매부' };
  }

  // Base is Female
  if (isSibMale) {
    if (older === true) return { title: '새언니', alt: '새언니, 언니' };
    if (older === false) return { title: '올케', alt: '올케' };
    return { title: '새언니/올케', alt: '새언니, 언니, 올케' };
  }
  if (older === true) return { title: '형부', alt: '형부' };
  if (older === false) {
    return { title: formatSeobang(spouse, '제부'), alt: '~서방, 제부' };
  }
  return { title: formatSeobang(spouse, '형부/제부'), alt: '형부, 제부' };
}

function buildGraphMaps(peopleList) {
  const byId = new Map(peopleList.map((p) => [p.id, p]));
  const effectiveParentsById = new Map();
  const childrenByParent = new Map();

  for (const p of peopleList) {
    const parents = p.parentIds.filter((pid) => byId.has(pid));
    // If only 1 parent is recorded and that parent has a single spouse, treat the spouse as co-parent for kinship
    if (parents.length === 1) {
      const onlyParent = byId.get(parents[0]);
      if (onlyParent && onlyParent.spouseIds.length === 1) {
        const coParentId = onlyParent.spouseIds[0];
        if (byId.has(coParentId) && coParentId !== p.id && !parents.includes(coParentId)) {
          parents.push(coParentId);
        }
      }
    }
    effectiveParentsById.set(p.id, parents);

    for (const pid of parents) {
      if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
      childrenByParent.get(pid).push(p);
    }
  }
  return { byId, effectiveParentsById, childrenByParent };
}

function findShortestBloodPath(fromId, toId, byId, effectiveParentsById, childrenByParent) {
  if (fromId === toId) return { up: 0, down: 0, nodes: [byId.get(fromId)] };

  const visited = new Set([fromId]);
  const queue = [{ id: fromId, up: 0, down: 0, path: [fromId] }];

  while (queue.length > 0) {
    const curr = queue.shift();
    const p = byId.get(curr.id);
    if (!p) continue;

    if (curr.down === 0) {
      const parents = effectiveParentsById.get(curr.id) || [];
      for (const pid of parents) {
        if (!byId.has(pid) || visited.has(pid)) continue;
        const nextPath = [...curr.path, pid];
        if (pid === toId) {
          return { up: curr.up + 1, down: 0, nodes: nextPath.map((id) => byId.get(id)) };
        }
        visited.add(pid);
        queue.push({ id: pid, up: curr.up + 1, down: 0, path: nextPath });
      }
    }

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

  if (up === 0 && down === 0) return { title: '나', alt: '나 (기준인)' };

  // Direct ancestors (직계 존속)
  if (down === 0) {
    if (up === 1) return { title: isTargetMale ? '아버지' : '어머니' };
    const firstParent = nodes[1];
    const isMaternal = firstParent && firstParent.gender === 'F';
    if (up === 2) {
      if (isMaternal) return { title: isTargetMale ? '외할아버지' : '외할머니' };
      return { title: isTargetMale ? '할아버지' : '할머니' };
    }
    if (up === 3) {
      if (isMaternal) return { title: isTargetMale ? '외증조할아버지' : '외증조할머니' };
      return { title: isTargetMale ? '증조할아버지' : '증조할머니' };
    }
    if (up === 4) return { title: isTargetMale ? '고조할아버지' : '고조할머니' };
    return { title: `${up}대조` };
  }

  // Direct descendants (직계 비속)
  if (up === 0) {
    if (down === 1) return { title: isTargetMale ? '아들' : '딸' };
    const firstChild = nodes[1];
    const isDaughterLine = firstChild && firstChild.gender === 'F';
    if (down === 2) {
      if (isDaughterLine) return { title: isTargetMale ? '외손자' : '외손녀' };
      return { title: isTargetMale ? '손자' : '손녀' };
    }
    if (down === 3) return { title: isTargetMale ? '증손자' : '증손녀' };
    if (down === 4) return { title: isTargetMale ? '고손자' : '고손녀' };
    return { title: `${down}대손` };
  }

  // Siblings (up=1, down=1)
  if (up === 1 && down === 1) {
    return { title: siblingTitle(base, target) };
  }

  // Sibling's children: 형·아우의 아들·딸 -> 조카 (up=1, down=2)
  if (up === 1 && down === 2) {
    return { title: '조카', alt: '조카 (이름 부름)' };
  }

  // Nephew/Niece's child: 조카의 아들/딸 -> 손자/손녀 (up=1, down=3)
  if (up === 1 && down === 3) {
    return { title: isTargetMale ? '손자' : '손녀', alt: `${isTargetMale ? '손자' : '손녀'} (이름 부름)` };
  }

  // Uncles / Aunts (up=2, down=1)
  if (up === 2 && down === 1) {
    const parent = nodes[1];
    const isMaternal = parent && parent.gender === 'F';
    if (isMaternal) {
      return { title: isTargetMale ? '외삼촌' : '이모' };
    }
    if (!isTargetMale) return { title: '고모' };
    const older = isOlderSibling(target, parent);
    if (older === true) return { title: '큰아버지' };
    if (older === false) return { title: '작은아버지' };
    return { title: '작은아버지', alt: '큰아버지/작은아버지' };
  }

  // First cousins (up=2, down=2)
  if (up === 2 && down === 2) {
    const parent = nodes[1];
    const parentSib = nodes[3];
    const isMaternal = parent && parent.gender === 'F';
    let prefix = '사촌';
    if (isMaternal) {
      prefix = parentSib && parentSib.gender === 'F' ? '이종사촌' : '외사촌';
    } else if (parentSib && parentSib.gender === 'F') {
      prefix = '고종사촌';
    }
    return { title: cousinOrSixTitle(prefix, base, target) };
  }

  // Cousin's children: 사촌 / 이종사촌 / 고종사촌 / 외사촌의 아들·딸 -> 조카 (up=2, down=3)
  if (up === 2 && down === 3) {
    return { title: '조카', alt: '조카 (이름 부름)' };
  }

  // Great-uncle / Great-aunt (up=3, down=1)
  if (up === 3 && down === 1) {
    const gp = nodes[2];
    const isMaternal = nodes[1] && nodes[1].gender === 'F';
    const isGpFemale = gp && gp.gender === 'F';

    // 아버지·어머니의 이모 (grandmother's sister) -> 이모할머니
    if (isGpFemale && !isTargetMale) {
      return { title: '이모할머니' };
    }
    // 외할머니의 남자 형제 -> 외삼촌할아버지
    if (isMaternal && isGpFemale && isTargetMale) {
      return { title: '외삼촌할아버지' };
    }
    // 아버지의 고모 (paternal grandfather's sister) -> 고모할머니
    if (!isMaternal && !isTargetMale) {
      return { title: '고모할머니' };
    }
    // 외할아버지의 남자 형제
    if (isMaternal && isTargetMale) {
      return { title: '외삼촌할아버지' };
    }
    // 친할아버지의 남자 형제 (종조부)
    const older = isOlderSibling(target, gp);
    if (older === true) return { title: '큰할아버지' };
    if (older === false) return { title: '작은할아버지' };
    return { title: '종조부' };
  }

  // Parent's first cousin: 아버지/어머니의 사촌 (up=3, down=2)
  if (up === 3 && down === 2) {
    const parent = nodes[1];
    const gp = nodes[2];
    const gpSib = nodes[4];
    const isMaternal = parent && parent.gender === 'F';
    if (isMaternal) {
      return { title: isTargetMale ? '외삼촌아저씨' : '이모아주머니' };
    }
    if (!isTargetMale) return { title: '고모아주머니' };
    const olderByAge = isOlderSibling(target, parent);
    const older = olderByAge !== null ? olderByAge : gpSib && gp ? isOlderSibling(gpSib, gp) : null;
    if (older === true) return { title: '아저씨/큰아버지' };
    if (older === false) return { title: '아저씨/작은아버지' };
    return { title: '아저씨/작은아버지', alt: '아저씨/큰아버지, 아저씨/작은아버지' };
  }

  // Parent's 6촌 (up=4, down=3)
  if (up === 4 && down === 3) {
    const parent = nodes[1];
    const isMaternal = parent && parent.gender === 'F';
    if (isMaternal) {
      return { title: isTargetMale ? '외삼촌아저씨' : '이모아주머니' };
    }
    return { title: isTargetMale ? '아저씨' : '고모아주머니' };
  }

  // 6촌 (up=3, down=3): "육촌" 대신 형/남동생, 누나/여동생, 오빠/남동생, 언니/여동생으로 호칭
  if (up === 3 && down === 3) {
    return { title: cousinOrSixTitle('', base, target) };
  }

  return { title: `${up + down}촌` };
}

function resolveSpouseOfBlood(base, bloodRel, blood, spouse) {
  const { up, down, nodes } = blood;
  const isSpouseMale = spouse.gender === 'M';

  // Direct ancestor's spouse
  if (down === 0) {
    if (up === 1) return { title: isSpouseMale ? '아버지' : '어머니' };
    const isMaternal = nodes[1] && nodes[1].gender === 'F';
    if (up === 2) {
      if (isMaternal) return { title: isSpouseMale ? '외할아버지' : '외할머니' };
      return { title: isSpouseMale ? '할아버지' : '할머니' };
    }
    if (up === 3) {
      if (isMaternal) return { title: isSpouseMale ? '외증조할아버지' : '외증조할머니' };
      return { title: isSpouseMale ? '증조할아버지' : '증조할머니' };
    }
    if (up === 4) return { title: isSpouseMale ? '고조할아버지' : '고조할머니' };
  }

  // Child's spouse
  if (up === 0 && down === 1) return { title: isSpouseMale ? '사위' : '며느리' };
  if (up === 0 && down === 2) return { title: isSpouseMale ? '손서' : '손부' };

  // Sibling's spouse
  if (up === 1 && down === 1) {
    return siblingSpouseTitle(base, bloodRel, spouse);
  }

  // Nephew/Niece's spouse (조카의 아내 -> 조카며느리)
  if (up === 1 && down === 2) {
    return { title: isSpouseMale ? '조카사위' : '조카며느리' };
  }

  // Uncle/Aunt's spouse (up=2, down=1)
  if (up === 2 && down === 1) {
    const parent = nodes[1];
    const isMaternal = parent && parent.gender === 'F';
    if (isMaternal) {
      return { title: bloodRel.gender === 'M' ? '외숙모' : '이모부' };
    }
    if (bloodRel.gender === 'F') return { title: '고모부' };
    const older = isOlderSibling(bloodRel, parent);
    if (older === true) return { title: '큰어머니' };
    if (older === false) return { title: '작은어머니' };
    return { title: '작은어머니', alt: '큰어머니/작은어머니' };
  }

  // Cousin's spouse (up=2, down=2)
  if (up === 2 && down === 2) {
    const parent = nodes[1];
    const parentSib = nodes[3];
    const isMaternal = parent && parent.gender === 'F';
    const older = isOlderSibling(bloodRel, base);

    // 이종사촌 배우자 (mother's sister's child's spouse)
    if (isMaternal && parentSib && parentSib.gender === 'F') {
      if (bloodRel.gender === 'M' && !isSpouseMale) {
        if (older === true) return { title: '이종사촌형수', alt: '이종사촌형수, 이종사촌제수' };
        if (older === false) return { title: '이종사촌제수', alt: '이종사촌형수, 이종사촌제수' };
        return { title: '이종사촌형수', alt: '이종사촌형수, 이종사촌제수' };
      }
      if (bloodRel.gender === 'F' && isSpouseMale) {
        return { title: '이종사촌매부', alt: '이종사촌매부, ~서방' };
      }
    }

    // 아버지의 조카며느리 (친사촌 남자의 부인)
    if (!isMaternal && parentSib && parentSib.gender === 'M' && bloodRel.gender === 'M' && !isSpouseMale) {
      if (base.gender === 'F') return { title: '사촌올케', alt: '사촌형수, 사촌제수, 사촌올케' };
      if (older === true) return { title: '사촌형수', alt: '사촌형수, 사촌제수, 사촌올케' };
      if (older === false) return { title: '사촌제수', alt: '사촌형수, 사촌제수, 사촌올케' };
      return { title: '사촌형수', alt: '사촌형수, 사촌제수, 사촌올케' };
    }

    const relInfo = resolveBloodKinship(base, bloodRel, blood);
    return { title: `${relInfo.title} 배우자` };
  }

  // Cousin's child's spouse (사촌 아들의 아내 / 이질의 아내 -> 조카며느리)
  if (up === 2 && down === 3) {
    return { title: isSpouseMale ? '조카사위' : '조카며느리' };
  }

  // Great-uncle / Great-aunt spouse (up=3, down=1)
  if (up === 3 && down === 1) {
    const gp = nodes[2];
    const isMaternal = nodes[1] && nodes[1].gender === 'F';
    const isGpFemale = gp && gp.gender === 'F';
    if (isMaternal && isGpFemale && bloodRel.gender === 'M') {
      return { title: '외숙모할머니' };
    }
    if (bloodRel.gender === 'M') {
      const older = isOlderSibling(bloodRel, gp);
      if (older === true) return { title: '큰할머니' };
      if (older === false) return { title: '작은할머니' };
      return { title: '작은할머니', alt: '큰할머니, 작은할머니' };
    }
    return { title: isGpFemale ? '이모할아버지' : '고모할아버지' };
  }

  // 6촌's spouse (up=3, down=3)
  if (up === 3 && down === 3) {
    return siblingSpouseTitle(base, bloodRel, spouse);
  }

  // Parent's cousin / 6촌's spouse (up=3,down=2 or up=4,down=3)
  if ((up === 3 && down === 2) || (up === 4 && down === 3)) {
    if (bloodRel.gender === 'M' && !isSpouseMale) {
      if (up === 3 && down === 2) {
        const parent = nodes[1];
        const gp = nodes[2];
        const gpSib = nodes[4];
        const olderByAge = isOlderSibling(bloodRel, parent);
        const older = olderByAge !== null ? olderByAge : gpSib && gp ? isOlderSibling(gpSib, gp) : null;
        if (older === true) return { title: '아주머니/큰어머니' };
        if (older === false) return { title: '아주머니/작은어머니' };
        return { title: '아주머니/작은어머니', alt: '아주머니/큰어머니, 아주머니/작은어머니' };
      }
      return { title: '아주머니' };
    }
    if (bloodRel.gender === 'F' && isSpouseMale) {
      return { title: '고모부아저씨' };
    }
  }

  const baseInfo = resolveBloodKinship(base, bloodRel, blood);
  return { title: `${baseInfo.title} 배우자` };
}

function resolveInLawFromSpouse(base, spouse, target, bloodFromSpouse) {
  const { up, down } = bloodFromSpouse;
  const isBaseMale = base.gender === 'M'; // true = 처가, false = 시가
  const isTargetMale = target.gender === 'M';

  // Spouse's parents
  if (up === 1 && down === 0) {
    if (isBaseMale) {
      return isTargetMale
        ? { title: '장인어른', alt: '장인어른, 아버님' }
        : { title: '장모님', alt: '장모님, 어머님' };
    }
    return { title: isTargetMale ? '아버님' : '어머님' };
  }

  // Spouse's grandparents
  if (up === 2 && down === 0) {
    if (isBaseMale) return { title: isTargetMale ? '처조부' : '처조모' };
    return { title: isTargetMale ? '시할아버지' : '시할머니' };
  }

  // Spouse's siblings
  if (up === 1 && down === 1) {
    const older = isOlderSibling(target, spouse);
    if (isBaseMale) {
      if (isTargetMale) {
        if (older === true) return { title: '형님', alt: '형님(손윗), 동서' };
        if (older === false) return { title: '처남' };
        return { title: '처남' };
      }
      if (older === true) return { title: '처형' };
      if (older === false) return { title: '처제' };
      return { title: '처형/처제' };
    }

    // Base is Female (시가)
    if (isTargetMale) {
      if (older === true) return { title: '아주버님' };
      if (older === false) {
        return isMarried(target)
          ? { title: '서방님', alt: '도련님(미혼), 서방님(기혼)' }
          : { title: '도련님', alt: '도련님(미혼), 서방님(기혼)' };
      }
      return { title: '도련님', alt: '도련님(미혼), 서방님(기혼)' };
    }
    if (older === true) return { title: '형님' };
    if (older === false) return { title: '아가씨' };
    return { title: '아가씨', alt: '형님(손윗)/아가씨(손아래)' };
  }

  // Spouse's nephew/niece
  if (up === 1 && down === 2) {
    return { title: isBaseMale ? '처조카' : '시조카' };
  }

  const raw = resolveBloodKinship(spouse, target, bloodFromSpouse);
  return { title: isBaseMale ? `처가 ${raw.title}` : `시가 ${raw.title}` };
}

function resolveSpouseOfInLaw(base, spouse, inLawRel, bloodFromSpouse, target) {
  const { up, down } = bloodFromSpouse;
  const isBaseMale = base.gender === 'M';

  // Spouse's sibling's spouse
  if (up === 1 && down === 1) {
    const older = isOlderSibling(inLawRel, spouse);
    if (isBaseMale) {
      // 아내 오빠의 아내 -> 아주머니, 아내 남동생의 아내 -> 처남댁
      if (inLawRel.gender === 'M') {
        return older === true ? { title: '아주머니' } : { title: '처남댁' };
      }
      // 아내 언니의 남편 -> 형님(손윗), 동서; 아내 여동생의 남편 -> ~서방, 동서
      if (older === true) return { title: '형님', alt: '형님(손윗), 동서' };
      if (older === false) return { title: formatSeobang(target, '동서'), alt: '~서방, 동서' };
      return { title: '동서', alt: '형님, ~서방, 동서' };
    }

    // Base is Female (시가)
    // 남편 형의 아내 -> 형님, 남편 남동생의 아내 -> 동서
    if (inLawRel.gender === 'M') {
      return older === true ? { title: '형님' } : { title: '동서' };
    }
    // 남편 누나의 남편 -> 아주버님, 남편 여동생의 남편 -> 서방님
    return older === true ? { title: '아주버님' } : { title: '서방님' };
  }

  const info = resolveInLawFromSpouse(base, spouse, inLawRel, bloodFromSpouse);
  return { title: `${info.title} 배우자` };
}

function resolveSadonKinship(cSpouse, target, blood) {
  const { up, down } = blood;
  const isMale = target.gender === 'M';

  if (up === 1 && down === 0) {
    return isMale ? { title: '사돈', alt: '바깥사돈' } : { title: '사부인', alt: '안사돈' };
  }
  if (up === 2 && down === 0) {
    return isMale
      ? { title: '사장', alt: '사장, 노사장' }
      : { title: '노사부인', alt: '노사부인' };
  }
  if (up >= 3 && down === 0) {
    return isMale ? { title: '노사장' } : { title: '노사부인' };
  }
  if (up === 1 && down === 1) {
    if (isMale) {
      return isMarried(target)
        ? { title: '사돈' }
        : { title: '사돈도령', alt: '사돈도령, 사돈총각' };
    }
    return isMarried(target) ? { title: '사돈' } : { title: '사돈처녀' };
  }
  return { title: isMale ? '사돈' : '사부인' };
}

/**
 * Compute a Map<personId, { title: string, chon: string, alt?: string }> for every person relative to rootId.
 */
export function computeKinshipMap(peopleList, rootId) {
  const result = new Map();
  if (!rootId || !peopleList || peopleList.length === 0) return result;

  const { byId, effectiveParentsById, childrenByParent } = buildGraphMaps(peopleList);
  const base = byId.get(rootId);
  if (!base) return result;

  result.set(base.id, { title: '나', chon: '기준', alt: '나 (기준인)' });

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
    const blood = findShortestBloodPath(base.id, p.id, byId, effectiveParentsById, childrenByParent);
    if (blood) {
      bloodPaths.set(p.id, blood);
      const resolved = resolveBloodKinship(base, p, blood);
      result.set(p.id, {
        title: resolved.title,
        alt: resolved.alt,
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
        const resolved = resolveSpouseOfBlood(base, rel, blood, sp);
        result.set(sid, {
          title: resolved.title,
          alt: resolved.alt,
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
      const b = findShortestBloodPath(sp.id, p.id, byId, effectiveParentsById, childrenByParent);
      if (b) {
        spBloodPaths.set(p.id, b);
        const resolved = resolveInLawFromSpouse(base, sp, p, b);
        result.set(p.id, {
          title: resolved.title,
          alt: resolved.alt,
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
          const resolved = resolveSpouseOfInLaw(base, sp, inLawRel, b, sp2);
          result.set(sp2Id, {
            title: resolved.title,
            alt: resolved.alt,
            chon: `${b.up + b.down}촌`,
          });
        }
      }
    }
  }

  // 5. Child-in-law's family (사돈, 사부인, 사장, 노사장, 노사부인, 사돈도령, 사돈처녀 + 그들의 배우자)
  const myChildren = childrenByParent.get(base.id) || [];
  for (const child of myChildren) {
    for (const cSpouseId of child.spouseIds) {
      const cSpouse = byId.get(cSpouseId);
      if (!cSpouse) continue;
      const sadonRelIds = [];
      for (const p of peopleList) {
        if (result.has(p.id)) continue;
        const b = findShortestBloodPath(cSpouse.id, p.id, byId, effectiveParentsById, childrenByParent);
        if (b && b.up >= 1 && b.down <= 1) {
          const resolved = resolveSadonKinship(cSpouse, p, b);
          result.set(p.id, {
            title: resolved.title,
            alt: resolved.alt,
            chon: '사돈',
          });
          sadonRelIds.push(p.id);
        }
      }
      for (const srId of sadonRelIds) {
        const sr = byId.get(srId);
        if (!sr) continue;
        for (const spId of sr.spouseIds) {
          if (result.has(spId)) continue;
          const sp = byId.get(spId);
          if (sp) {
            result.set(sp.id, {
              title: sp.gender === 'M' ? '사돈' : '사부인',
              chon: '사돈',
            });
          }
        }
      }
    }
  }

  // 6. Blood relative's spouse's natal family (형제·친척의 배우자 본가 -> 사돈)
  for (const [bloodId] of bloodPaths.entries()) {
    const rel = byId.get(bloodId);
    if (!rel) continue;
    for (const sid of rel.spouseIds) {
      const sp = byId.get(sid);
      if (!sp) continue;
      for (const p of peopleList) {
        if (result.has(p.id)) continue;
        const b = findShortestBloodPath(sp.id, p.id, byId, effectiveParentsById, childrenByParent);
        if (b) {
          const resolved = b.up >= 1 && b.down <= 1
            ? resolveSadonKinship(sp, p, b)
            : { title: p.gender === 'M' ? '사돈' : '사부인' };
          result.set(p.id, {
            title: resolved.title,
            alt: resolved.alt,
            chon: '사돈',
          });
        }
      }
    }
  }

  // 7. Connected-component fallback: any remaining connected person (e.g. multi-hop in-laws / 사돈의 배우자)
  const adj = new Map();
  const linkEdge = (a, b) => {
    if (!byId.has(a) || !byId.has(b)) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  };
  for (const p of peopleList) {
    for (const pid of effectiveParentsById.get(p.id) || []) linkEdge(p.id, pid);
    for (const sid of p.spouseIds) linkEdge(p.id, sid);
  }
  const seen = new Set([base.id]);
  const q = [base.id];
  while (q.length > 0) {
    const curr = q.shift();
    for (const nb of adj.get(curr) || []) {
      if (seen.has(nb)) continue;
      seen.add(nb);
      q.push(nb);
      if (!result.has(nb)) {
        const p = byId.get(nb);
        result.set(nb, {
          title: p && p.gender === 'F' ? '사부인' : '사돈',
          chon: '인척',
        });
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

  for (const sid of target.spouseIds) {
    const sp = byId.get(sid);
    if (hasName(sp)) {
      return `${sp.name}의 배우자`;
    }
  }

  const knownParents = target.parentIds.map((pid) => byId.get(pid)).filter(hasName);
  if (knownParents.length > 0) {
    const parentLabel = knownParents.map((p) => p.name).join('·');
    const orderText = target.siblingOrder ? ` (${target.siblingOrder}째)` : '';
    return `${parentLabel}의 ${target.gender === 'M' ? '아들' : '딸'}${orderText}`;
  }

  const knownKids = (childrenByParent.get(target.id) || []).filter(hasName);
  if (knownKids.length > 0) {
    return `${knownKids[0].name}의 ${target.gender === 'M' ? '아버지' : '어머니'}`;
  }

  if (target.parentIds.length > 0) {
    const parentSet = new Set(target.parentIds);
    const knownSib = peopleList.find(
      (p) => p.id !== target.id && hasName(p) && p.parentIds.some((pid) => parentSet.has(pid))
    );
    if (knownSib) {
      return `${knownSib.name}의 ${siblingTitle(knownSib, target)}`;
    }
  }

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

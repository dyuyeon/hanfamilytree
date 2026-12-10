/**
 * Family Tree Relational Data Structure
 *
 * Normalized flat table of Person records designed for clean CSV export/import:
 * - id: string (unique, e.g., "P001")
 * - name: string
 * - gender: "M" | "F"
 * - isDeceased: boolean
 * - birthYear: string
 * - deathYear: string
 * - spouseIds: string[]  (bidirectional reference)
 * - parentIds: string[]  (up to 2 parent IDs)
 * - siblingOrder: number | null (explicit left-to-right order among siblings)
 * - note: string
 * - photoDataUrl: string (compressed data:image/jpeg;base64,... or "")
 */

const STORAGE_KEY = 'hanfamilytree_data_v1';

export class FamilyTreeStore {
  constructor() {
    this.people = new Map();
    this.nextIdNum = 1;
    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    this.saveToStorage();
    for (const fn of this.listeners) {
      fn(this);
    }
  }

  generateId() {
    while (this.people.has(`P${String(this.nextIdNum).padStart(3, '0')}`)) {
      this.nextIdNum += 1;
    }
    const id = `P${String(this.nextIdNum).padStart(3, '0')}`;
    this.nextIdNum += 1;
    return id;
  }

  syncNextId() {
    let maxNum = 0;
    for (const id of this.people.keys()) {
      const m = /^P(\d+)$/.exec(id);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > maxNum) maxNum = n;
      }
    }
    this.nextIdNum = maxNum + 1;
  }

  getAll() {
    return Array.from(this.people.values());
  }

  get(id) {
    return this.people.get(id) || null;
  }

  getChildren(personId) {
    return this.getAll().filter((p) => p.parentIds.includes(personId));
  }

  getSpouses(personId) {
    const p = this.get(personId);
    if (!p) return [];
    return p.spouseIds.map((sid) => this.get(sid)).filter(Boolean);
  }

  getParents(personId) {
    const p = this.get(personId);
    if (!p) return [];
    return p.parentIds.map((pid) => this.get(pid)).filter(Boolean);
  }

  sortPeopleList(arr) {
    return [...arr].sort((a, b) => {
      const oa = a.siblingOrder != null && Number.isFinite(a.siblingOrder) ? a.siblingOrder : Infinity;
      const ob = b.siblingOrder != null && Number.isFinite(b.siblingOrder) ? b.siblingOrder : Infinity;
      if (oa !== ob) return oa - ob;

      const ya = parseInt(a.birthYear, 10);
      const yb = parseInt(b.birthYear, 10);
      if (!Number.isNaN(ya) && !Number.isNaN(yb) && ya !== yb) return ya - yb;

      return a.id.localeCompare(b.id);
    });
  }

  getSiblings(personId) {
    const target = this.get(personId);
    if (!target || target.parentIds.length === 0) return [];
    const parentSet = new Set(target.parentIds);
    const siblings = this.getAll().filter(
      (p) => p.parentIds.length > 0 && p.parentIds.some((pid) => parentSet.has(pid))
    );
    return this.sortPeopleList(siblings);
  }

  moveSibling(personId, direction) {
    const siblings = this.getSiblings(personId);
    if (siblings.length < 2) return false;

    const idx = siblings.findIndex((s) => s.id === personId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= siblings.length) return false;

    // Normalize siblingOrder to 1..N first, then swap
    siblings.forEach((s, i) => {
      s.siblingOrder = i + 1;
    });
    const temp = siblings[idx].siblingOrder;
    siblings[idx].siblingOrder = siblings[targetIdx].siblingOrder;
    siblings[targetIdx].siblingOrder = temp;

    this.notify();
    return true;
  }

  addPerson(data = {}) {
    const id = data.id || this.generateId();
    const parsedOrder =
      data.siblingOrder !== undefined && data.siblingOrder !== null && data.siblingOrder !== ''
        ? Number(data.siblingOrder)
        : null;
    const person = {
      id,
      name: (data.name || '새 인물').trim(),
      gender: data.gender === 'F' ? 'F' : 'M',
      isDeceased: Boolean(data.isDeceased),
      birthYear: (data.birthYear || '').toString().trim(),
      deathYear: (data.deathYear || '').toString().trim(),
      spouseIds: Array.isArray(data.spouseIds) ? [...new Set(data.spouseIds)] : [],
      parentIds: Array.isArray(data.parentIds) ? [...new Set(data.parentIds)].slice(0, 2) : [],
      siblingOrder: Number.isFinite(parsedOrder) ? parsedOrder : null,
      note: (data.note || '').toString(),
      photoDataUrl: data.photoDataUrl || '',
    };
    this.people.set(id, person);
    this.syncNextId();
    this.notify();
    return person;
  }

  updatePerson(id, updates) {
    const person = this.people.get(id);
    if (!person) return null;

    if (updates.name !== undefined) person.name = updates.name.trim() || '이름 없음';
    if (updates.gender !== undefined) person.gender = updates.gender === 'F' ? 'F' : 'M';
    if (updates.isDeceased !== undefined) person.isDeceased = Boolean(updates.isDeceased);
    if (updates.birthYear !== undefined) person.birthYear = updates.birthYear.toString().trim();
    if (updates.deathYear !== undefined) person.deathYear = updates.deathYear.toString().trim();
    if (updates.siblingOrder !== undefined) {
      const n = updates.siblingOrder === '' || updates.siblingOrder === null ? null : Number(updates.siblingOrder);
      person.siblingOrder = Number.isFinite(n) ? n : null;
    }
    if (updates.note !== undefined) person.note = updates.note.toString();
    if (updates.photoDataUrl !== undefined) person.photoDataUrl = updates.photoDataUrl || '';

    this.notify();
    return person;
  }

  addSpouse(basePersonId, spouseData = {}) {
    const base = this.get(basePersonId);
    if (!base) return null;

    const defaultGender = base.gender === 'M' ? 'F' : 'M';
    const id = this.generateId();
    const spouse = {
      id,
      name: (spouseData.name || `${base.name}의 배우자`).trim(),
      gender: spouseData.gender || defaultGender,
      isDeceased: Boolean(spouseData.isDeceased),
      birthYear: (spouseData.birthYear || '').toString().trim(),
      deathYear: (spouseData.deathYear || '').toString().trim(),
      spouseIds: [base.id],
      parentIds: [],
      siblingOrder: null,
      note: (spouseData.note || '').toString(),
      photoDataUrl: spouseData.photoDataUrl || '',
    };

    this.people.set(id, spouse);
    if (!base.spouseIds.includes(id)) {
      base.spouseIds.push(id);
    }

    // If base person already has children with only 1 parent, optionally link them to the new spouse if base had no prior spouse
    if (base.spouseIds.length === 1) {
      for (const child of this.getChildren(base.id)) {
        if (child.parentIds.length === 1 && !child.parentIds.includes(id)) {
          child.parentIds.push(id);
        }
      }
    }

    this.notify();
    return spouse;
  }

  addChild(basePersonId, childData = {}, coParentId = null) {
    const base = this.get(basePersonId);
    if (!base) return null;

    const parentIds = [base.id];
    const resolvedCoParent = coParentId || (base.spouseIds.length > 0 ? base.spouseIds[0] : null);
    if (resolvedCoParent && this.people.has(resolvedCoParent) && !parentIds.includes(resolvedCoParent)) {
      parentIds.push(resolvedCoParent);
    }

    // Determine next siblingOrder among existing children of these parents
    const existingChildren = this.getAll().filter((p) =>
      p.parentIds.some((pid) => parentIds.includes(pid))
    );
    const maxOrder = existingChildren.reduce(
      (max, c) => (c.siblingOrder != null && Number.isFinite(c.siblingOrder) ? Math.max(max, c.siblingOrder) : max),
      existingChildren.length
    );

    const id = this.generateId();
    const child = {
      id,
      name: (childData.name || '새 자녀').trim(),
      gender: childData.gender === 'F' ? 'F' : 'M',
      isDeceased: Boolean(childData.isDeceased),
      birthYear: (childData.birthYear || '').toString().trim(),
      deathYear: (childData.deathYear || '').toString().trim(),
      spouseIds: [],
      parentIds,
      siblingOrder:
        childData.siblingOrder != null && Number.isFinite(Number(childData.siblingOrder))
          ? Number(childData.siblingOrder)
          : maxOrder + 1,
      note: (childData.note || '').toString(),
      photoDataUrl: childData.photoDataUrl || '',
    };

    this.people.set(id, child);
    this.notify();
    return child;
  }

  addParent(childId, parentData = {}) {
    const child = this.get(childId);
    if (!child || child.parentIds.length >= 2) return null;

    const existingParent = child.parentIds.length === 1 ? this.get(child.parentIds[0]) : null;
    const defaultGender = existingParent ? (existingParent.gender === 'M' ? 'F' : 'M') : 'M';

    const id = this.generateId();
    const parent = {
      id,
      name: (parentData.name || (defaultGender === 'M' ? '아버지' : '어머니')).trim(),
      gender: parentData.gender || defaultGender,
      isDeceased: Boolean(parentData.isDeceased),
      birthYear: (parentData.birthYear || '').toString().trim(),
      deathYear: (parentData.deathYear || '').toString().trim(),
      spouseIds: existingParent ? [existingParent.id] : [],
      parentIds: [],
      siblingOrder: null,
      note: (parentData.note || '').toString(),
      photoDataUrl: parentData.photoDataUrl || '',
    };

    this.people.set(id, parent);
    child.parentIds.push(id);

    if (existingParent && !existingParent.spouseIds.includes(id)) {
      existingParent.spouseIds.push(id);
    }

    this.notify();
    return parent;
  }

  deletePerson(id) {
    if (!this.people.has(id)) return false;
    this.people.delete(id);

    for (const p of this.people.values()) {
      p.spouseIds = p.spouseIds.filter((sid) => sid !== id);
      p.parentIds = p.parentIds.filter((pid) => pid !== id);
    }

    this.notify();
    return true;
  }

  replaceAll(records) {
    this.people.clear();
    for (const rec of records) {
      if (!rec.id) continue;
      const parsedOrder =
        rec.siblingOrder !== undefined && rec.siblingOrder !== null && rec.siblingOrder !== ''
          ? Number(rec.siblingOrder)
          : null;
      this.people.set(rec.id, {
        id: String(rec.id).trim(),
        name: (rec.name || '이름 없음').trim(),
        gender: rec.gender === 'F' ? 'F' : 'M',
        isDeceased: Boolean(rec.isDeceased),
        birthYear: (rec.birthYear || '').toString().trim(),
        deathYear: (rec.deathYear || '').toString().trim(),
        spouseIds: Array.isArray(rec.spouseIds) ? [...new Set(rec.spouseIds.filter(Boolean))] : [],
        parentIds: Array.isArray(rec.parentIds) ? [...new Set(rec.parentIds.filter(Boolean))].slice(0, 2) : [],
        siblingOrder: Number.isFinite(parsedOrder) ? parsedOrder : null,
        note: (rec.note || '').toString(),
        photoDataUrl: rec.photoDataUrl || '',
      });
    }

    // Clean dangling references & ensure spouse symmetry
    for (const p of this.people.values()) {
      p.spouseIds = p.spouseIds.filter((sid) => sid !== p.id && this.people.has(sid));
      p.parentIds = p.parentIds.filter((pid) => pid !== p.id && this.people.has(pid));
      for (const sid of p.spouseIds) {
        const sp = this.people.get(sid);
        if (sp && !sp.spouseIds.includes(p.id)) {
          sp.spouseIds.push(p.id);
        }
      }
    }

    this.syncNextId();
    this.notify();
  }

  clearAll() {
    this.people.clear();
    this.nextIdNum = 1;
    this.notify();
  }

  loadSampleData() {
    const sample = [
      {
        id: 'P001',
        name: '한영수',
        gender: 'M',
        isDeceased: true,
        birthYear: '1938',
        deathYear: '2018',
        spouseIds: ['P002'],
        parentIds: [],
        note: '할아버지',
        photoDataUrl: '',
      },
      {
        id: 'P002',
        name: '김순자',
        gender: 'F',
        isDeceased: false,
        birthYear: '1941',
        deathYear: '',
        spouseIds: ['P001'],
        parentIds: [],
        note: '할머니',
        photoDataUrl: '',
      },
      {
        id: 'P003',
        name: '한민호',
        gender: 'M',
        isDeceased: false,
        birthYear: '1965',
        deathYear: '',
        spouseIds: ['P004'],
        parentIds: ['P001', 'P002'],
        note: '아버지',
        photoDataUrl: '',
      },
      {
        id: 'P004',
        name: '이정희',
        gender: 'F',
        isDeceased: false,
        birthYear: '1967',
        deathYear: '',
        spouseIds: ['P003'],
        parentIds: [],
        note: '어머니',
        photoDataUrl: '',
      },
      {
        id: 'P005',
        name: '한미영',
        gender: 'F',
        isDeceased: false,
        birthYear: '1969',
        deathYear: '',
        spouseIds: ['P006'],
        parentIds: ['P001', 'P002'],
        note: '고모',
        photoDataUrl: '',
      },
      {
        id: 'P006',
        name: '박성훈',
        gender: 'M',
        isDeceased: false,
        birthYear: '1968',
        deathYear: '',
        spouseIds: ['P005'],
        parentIds: [],
        note: '고모부',
        photoDataUrl: '',
      },
      {
        id: 'P007',
        name: '한지우',
        gender: 'M',
        isDeceased: false,
        birthYear: '1993',
        deathYear: '',
        spouseIds: ['P008'],
        parentIds: ['P003', 'P004'],
        note: '나',
        photoDataUrl: '',
      },
      {
        id: 'P008',
        name: '최서연',
        gender: 'F',
        isDeceased: false,
        birthYear: '1994',
        deathYear: '',
        spouseIds: ['P007'],
        parentIds: [],
        note: '배우자',
        photoDataUrl: '',
      },
      {
        id: 'P009',
        name: '한수빈',
        gender: 'F',
        isDeceased: false,
        birthYear: '1996',
        deathYear: '',
        spouseIds: [],
        parentIds: ['P003', 'P004'],
        note: '여동생',
        photoDataUrl: '',
      },
      {
        id: 'P010',
        name: '한도윤',
        gender: 'M',
        isDeceased: false,
        birthYear: '2023',
        deathYear: '',
        spouseIds: [],
        parentIds: ['P007', 'P008'],
        note: '아들',
        photoDataUrl: '',
      },
      {
        id: 'P011',
        name: '박서준',
        gender: 'M',
        isDeceased: false,
        birthYear: '1997',
        deathYear: '',
        spouseIds: [],
        parentIds: ['P005', 'P006'],
        note: '사촌동생',
        photoDataUrl: '',
      },
    ];
    this.replaceAll(sample);
  }

  saveToStorage() {
    try {
      const payload = JSON.stringify(this.getAll());
      localStorage.setItem(STORAGE_KEY, payload);
    } catch (err) {
      console.warn('LocalStorage 저장 실패:', err);
    }
  }

  loadFromStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        this.replaceAll(parsed);
        return true;
      }
    } catch (err) {
      console.warn('LocalStorage 불러오기 실패:', err);
    }
    return false;
  }
}

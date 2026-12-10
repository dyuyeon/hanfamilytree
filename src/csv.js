/**
 * RFC 4180 Compliant CSV Export & Import for Family Tree Data
 *
 * Schema columns:
 * id,name,gender,is_deceased,birth_year,death_year,spouse_ids,parent_ids,note,photo_data_url
 *
 * - Uses UTF-8 BOM (\uFEFF) so Microsoft Excel opens Korean text cleanly.
 * - Multi-value ID fields (spouse_ids, parent_ids) are joined by ';'.
 */

export const CSV_HEADERS = [
  'id',
  'name',
  'gender',
  'is_deceased',
  'birth_year',
  'death_year',
  'spouse_ids',
  'parent_ids',
  'sibling_order',
  'note',
  'photo_data_url',
];

function escapeCsvCell(value) {
  const str = value == null ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportPeopleToCsv(people, { includePhotos = true } = {}) {
  const headers = includePhotos
    ? CSV_HEADERS
    : CSV_HEADERS.filter((h) => h !== 'photo_data_url');

  const lines = [headers.join(',')];

  for (const p of people) {
    const row = [
      p.id,
      p.name,
      p.gender,
      p.isDeceased ? 'true' : 'false',
      p.birthYear || '',
      p.deathYear || '',
      (p.spouseIds || []).join(';'),
      (p.parentIds || []).join(';'),
      p.siblingOrder != null && Number.isFinite(p.siblingOrder) ? String(p.siblingOrder) : '',
      p.note || '',
    ];
    if (includePhotos) {
      row.push(p.photoDataUrl || '');
    }
    lines.push(row.map(escapeCsvCell).join(','));
  }

  // Prefix UTF-8 BOM for Excel Korean compatibility
  return '\uFEFF' + lines.join('\r\n');
}

export function downloadCsvFile(csvText, filename = 'family_tree.csv') {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Full RFC 4180 CSV parser supporting quoted newlines and escaped quotes.
 */
function parseCsvRows(text) {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

export function parseCsvToPeople(csvText) {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    throw new Error('CSV 파일에 헤더와 최소 1개 이상의 데이터 행이 필요합니다.');
  }

  const headerMap = new Map();
  rows[0].forEach((h, idx) => {
    headerMap.set(h.trim().toLowerCase(), idx);
  });

  if (!headerMap.has('id') || !headerMap.has('name')) {
    throw new Error('CSV 헤더에 필수 컬럼(id, name)이 없습니다.');
  }

  const getCol = (r, colName) => {
    const idx = headerMap.get(colName);
    return idx !== undefined && idx < r.length ? r[idx].trim() : '';
  };

  const people = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const id = getCol(r, 'id');
    if (!id) continue;

    const genderRaw = getCol(r, 'gender').toUpperCase();
    const gender = genderRaw === 'F' || genderRaw === '여' || genderRaw === 'FEMALE' ? 'F' : 'M';
    const deceasedRaw = getCol(r, 'is_deceased').toLowerCase();
    const isDeceased = deceasedRaw === 'true' || deceasedRaw === '1' || deceasedRaw === 'yes' || deceasedRaw === '사망';

    const spouseRaw = getCol(r, 'spouse_ids');
    const parentRaw = getCol(r, 'parent_ids');
    const siblingOrderRaw = getCol(r, 'sibling_order');
    const siblingOrderNum = siblingOrderRaw !== '' ? Number(siblingOrderRaw) : null;

    people.push({
      id,
      name: getCol(r, 'name') || '이름 없음',
      gender,
      isDeceased,
      birthYear: getCol(r, 'birth_year'),
      deathYear: getCol(r, 'death_year'),
      spouseIds: spouseRaw ? spouseRaw.split(';').map((s) => s.trim()).filter(Boolean) : [],
      parentIds: parentRaw ? parentRaw.split(';').map((s) => s.trim()).filter(Boolean) : [],
      siblingOrder: Number.isFinite(siblingOrderNum) ? siblingOrderNum : null,
      note: getCol(r, 'note'),
      photoDataUrl: getCol(r, 'photo_data_url'),
    });
  }

  if (people.length === 0) {
    throw new Error('불러올 수 있는 인물 데이터가 없습니다.');
  }

  return people;
}

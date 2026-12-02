export interface MrzFieldCheck {
  valid: boolean;
  expected: number;
  actual: number | null;
}

export interface ParsedTd3PassportMrz {
  documentType: string;
  issuingCountry: string;
  surname: string;
  givenNames: string;
  fullName: string;
  documentNumber: string;
  nationality: string;
  dateOfBirth: string | null;
  sex: 'M' | 'F' | 'X' | null;
  expiryDate: string | null;
  personalNumber: string | null;
  rawLine1: string;
  rawLine2: string;
  checksums: {
    documentNumber: MrzFieldCheck;
    dateOfBirth: MrzFieldCheck;
    expiryDate: MrzFieldCheck;
    personalNumber: MrzFieldCheck;
    composite: MrzFieldCheck;
    allValid: boolean;
  };
  warnings: string[];
  expired: boolean;
  expiringSoon: boolean;
  inconsistentDates: boolean;
}

const MRZ_WEIGHTS = [7, 3, 1];

export function mrzCharValue(ch: string): number {
  if (ch === '<') return 0;
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48; // 0-9
  if (code >= 65 && code <= 90) return code - 55; // A=10 .. Z=35
  return 0;
}

export function computeMrzCheckDigit(field: string): number {
  let sum = 0;
  for (let i = 0; i < field.length; i++) {
    sum += mrzCharValue(field[i].toUpperCase()) * MRZ_WEIGHTS[i % 3];
  }
  return sum % 10;
}

function parseCheckDigitChar(ch: string): number | null {
  if (/^[0-9]$/.test(ch)) return Number(ch);
  return null;
}

function parseMrzDate(yymmdd: string, kind: 'dob' | 'expiry'): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  const dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;

  const currentYear = new Date().getUTCFullYear();
  const currentTwoDigit = currentYear % 100;
  let fullYear: number;
  if (kind === 'dob') {
    fullYear = yy > currentTwoDigit ? 1900 + yy : 2000 + yy;
  } else {
    // Expiry years can extend past currentTwoDigit, e.g. 2036; pivot conservatively at -30/+70 years
    const baseCentury = Math.floor(currentYear / 100) * 100;
    fullYear = baseCentury + yy;
    if (fullYear < currentYear - 30) fullYear += 100;
  }

  const probe = new Date(Date.UTC(fullYear, mm - 1, dd));
  if (
    probe.getUTCFullYear() !== fullYear ||
    probe.getUTCMonth() !== mm - 1 ||
    probe.getUTCDate() !== dd
  ) {
    return null;
  }

  return `${fullYear}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

function cleanMrzNamePart(raw: string): string {
  return raw
    .replace(/<+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeMrzLine(line: string): string {
  return line
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/[^A-Z0-9<]/g, '<');
}

export function findTd3MrzLines(text: string): [string, string] | null {
  const rawLines = String(text || '')
    .split(/\r?\n/)
    .map(normalizeMrzLine)
    .filter((l) => l.length >= 42 && l.length <= 46);

  for (let i = 0; i < rawLines.length - 1; i++) {
    const l1 = rawLines[i].padEnd(44, '<').slice(0, 44);
    const l2 = rawLines[i + 1].padEnd(44, '<').slice(0, 44);
    if (l1.startsWith('P') && l1.includes('<<') && /^[A-Z0-9<]{9}[0-9<][A-Z]{3}[0-9]{6}[0-9<][MFX<][0-9]{6}/.test(l2)) {
      return [l1, l2];
    }
  }

  // Also search inline if OCR collapsed newlines into space-separated tokens
  const flat = String(text || '').toUpperCase().replace(/[^A-Z0-9<\n]/g, ' ');
  const m = flat.match(/(P[A-Z<][A-Z]{3}[A-Z0-9<]{39})\s+([A-Z0-9<]{9}[0-9][A-Z]{3}[0-9]{6}[0-9][MFX<][0-9]{6}[0-9][A-Z0-9<]{14,16})/);
  if (m) {
    return [m[1].padEnd(44, '<').slice(0, 44), m[2].padEnd(44, '<').slice(0, 44)];
  }
  return null;
}

export function parseTd3Mrz(line1Raw: string, line2Raw: string, now = new Date()): ParsedTd3PassportMrz {
  const line1 = normalizeMrzLine(line1Raw).padEnd(44, '<').slice(0, 44);
  const line2 = normalizeMrzLine(line2Raw).padEnd(44, '<').slice(0, 44);

  const documentType = line1.slice(0, 2).replace(/<+$/g, '');
  const issuingCountry = line1.slice(2, 5).replace(/<+$/g, '');
  const namesRaw = line1.slice(5);
  const nameSplitIdx = namesRaw.indexOf('<<');
  const surname = cleanMrzNamePart(nameSplitIdx >= 0 ? namesRaw.slice(0, nameSplitIdx) : namesRaw);
  const givenNames = cleanMrzNamePart(nameSplitIdx >= 0 ? namesRaw.slice(nameSplitIdx + 2) : '');
  const fullName = [givenNames, surname].filter(Boolean).join(' ').trim();

  const docNumField = line2.slice(0, 9);
  const docNumActual = parseCheckDigitChar(line2[9]);
  const docNumExpected = computeMrzCheckDigit(docNumField);

  const nationality = line2.slice(10, 13).replace(/<+$/g, '');
  const dobField = line2.slice(13, 19);
  const dobActual = parseCheckDigitChar(line2[19]);
  const dobExpected = computeMrzCheckDigit(dobField);

  const sexChar = line2[20];
  const sex: 'M' | 'F' | 'X' | null = sexChar === 'M' || sexChar === 'F' ? sexChar : sexChar === 'X' || sexChar === '<' ? 'X' : null;

  const expField = line2.slice(21, 27);
  const expActual = parseCheckDigitChar(line2[27]);
  const expExpected = computeMrzCheckDigit(expField);

  const personalField = line2.slice(28, 42);
  const personalActual = parseCheckDigitChar(line2[42]);
  const personalExpected = computeMrzCheckDigit(personalField);

  const compositeInput = line2.slice(0, 10) + line2.slice(13, 20) + line2.slice(21, 43);
  const compositeActual = parseCheckDigitChar(line2[43]);
  const compositeExpected = computeMrzCheckDigit(compositeInput);

  const personalIsFiller = /^<+$/.test(personalField) && line2[42] === '<';
  const checksums = {
    documentNumber: { valid: docNumActual === docNumExpected, expected: docNumExpected, actual: docNumActual },
    dateOfBirth: { valid: dobActual === dobExpected, expected: dobExpected, actual: dobActual },
    expiryDate: { valid: expActual === expExpected, expected: expExpected, actual: expActual },
    personalNumber: {
      valid: personalIsFiller ? true : personalActual === personalExpected,
      expected: personalExpected,
      actual: personalIsFiller ? 0 : personalActual,
    },
    composite: { valid: compositeActual === compositeExpected, expected: compositeExpected, actual: compositeActual },
    allValid: false,
  };
  checksums.allValid =
    checksums.documentNumber.valid &&
    checksums.dateOfBirth.valid &&
    checksums.expiryDate.valid &&
    checksums.personalNumber.valid &&
    checksums.composite.valid;

  const dateOfBirth = parseMrzDate(dobField, 'dob');
  const expiryDate = parseMrzDate(expField, 'expiry');
  const warnings: string[] = [];

  if (!checksums.documentNumber.valid) warnings.push('Passport number MRZ check digit failed.');
  if (!checksums.dateOfBirth.valid) warnings.push('Date of birth MRZ check digit failed.');
  if (!checksums.expiryDate.valid) warnings.push('Expiry date MRZ check digit failed.');
  if (!checksums.composite.valid) warnings.push('Composite MRZ check digit failed.');

  const todayStr = now.toISOString().slice(0, 10);
  const sixMonthsLater = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  let expired = false;
  let expiringSoon = false;
  let inconsistentDates = false;

  if (expiryDate) {
    if (expiryDate < todayStr) {
      expired = true;
      warnings.push(`Passport expired on ${expiryDate}.`);
    } else if (expiryDate < sixMonthsLater) {
      expiringSoon = true;
      warnings.push(`Passport expires within 6 months (${expiryDate}).`);
    }
  } else {
    warnings.push('MRZ expiry date could not be parsed into a valid calendar date.');
  }

  if (dateOfBirth) {
    if (dateOfBirth > todayStr) {
      inconsistentDates = true;
      warnings.push('Date of birth is in the future.');
    }
    if (expiryDate && dateOfBirth >= expiryDate) {
      inconsistentDates = true;
      warnings.push('Date of birth is not earlier than expiry date.');
    }
  } else {
    warnings.push('MRZ date of birth could not be parsed into a valid calendar date.');
  }

  return {
    documentType,
    issuingCountry,
    surname,
    givenNames,
    fullName,
    documentNumber: docNumField.replace(/<+$/g, ''),
    nationality,
    dateOfBirth,
    sex,
    expiryDate,
    personalNumber: personalField.replace(/<+$/g, '') || null,
    rawLine1: line1,
    rawLine2: line2,
    checksums,
    warnings,
    expired,
    expiringSoon,
    inconsistentDates,
  };
}

/**
 * Helper to build a valid ICAO 9303 TD3 synthetic MRZ pair (for tests & fixtures only).
 */
export function buildSyntheticTd3Mrz(input: {
  issuingCountry: string;
  surname: string;
  givenNames: string;
  documentNumber: string;
  nationality: string;
  dobYymmdd: string;
  sex: 'M' | 'F' | 'X';
  expiryYymmdd: string;
  personalNumber?: string;
}): [string, string] {
  const pad = (s: string, len: number) => s.toUpperCase().replace(/[^A-Z0-9<]/g, '<').padEnd(len, '<').slice(0, len);
  const namePart = `${input.surname.toUpperCase().replace(/\s+/g, '<')}<<${input.givenNames.toUpperCase().replace(/\s+/g, '<')}`;
  const line1 = `P<${pad(input.issuingCountry, 3)}${pad(namePart, 39)}`;

  const docNum = pad(input.documentNumber, 9);
  const docCd = computeMrzCheckDigit(docNum);
  const nat = pad(input.nationality, 3);
  const dob = pad(input.dobYymmdd, 6);
  const dobCd = computeMrzCheckDigit(dob);
  const sex = input.sex;
  const exp = pad(input.expiryYymmdd, 6);
  const expCd = computeMrzCheckDigit(exp);
  const personal = pad(input.personalNumber || '', 14);
  const personalCd = /^<+$/.test(personal) ? '<' : String(computeMrzCheckDigit(personal));
  const compositeInput = `${docNum}${docCd}${dob}${dobCd}${exp}${expCd}${personal}${personalCd}`;
  const compositeCd = computeMrzCheckDigit(compositeInput);

  const line2 = `${docNum}${docCd}${nat}${dob}${dobCd}${sex}${exp}${expCd}${personal}${personalCd}${compositeCd}`;
  return [line1, line2];
}

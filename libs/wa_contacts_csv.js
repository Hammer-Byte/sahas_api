const axios = require("axios");
const { parse } = require("csv-parse/sync");
const { normalizeIndianPhone } = require("../utils");
const { parseSheetBuffer } = require("./wa_sheet");
const { PHONE_HEADERS, NAME_HEADERS, EMAIL_HEADERS, NOTES_HEADERS, normalizeHeader, pickField, cleanPhone } = require("./wa_phone");

const LIST_LIMIT = 500;

const normalizeCsvHeader = normalizeHeader;

function normalizeRecord(raw) {
    const normalized = {};
    Object.entries(raw || {}).forEach(([key, value]) => {
        normalized[normalizeCsvHeader(key)] = typeof value === "string" ? value.trim() : value;
    });
    return normalized;
}

// A file without any phone column would otherwise show every row as "invalid" with no hint why.
function requirePhoneColumn(rows) {
    const found = new Set();
    (rows || []).forEach((row) => Object.keys(row || {}).forEach((key) => found.add(normalizeCsvHeader(key))));
    if ([...found].some((key) => PHONE_HEADERS.includes(key))) return null;
    const list = [...found].filter(Boolean).slice(0, 10).join(", ") || "none";
    return `We could not find a phone column. Name the first-row heading of that column "phone" (or mobile, number, whatsapp). Columns found in your file: ${list}`;
}

function parseCsvText(csvText) {
    return parse(csvText, {
        columns: true,
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true,
    });
}

async function fetchCsvRecords({ csv_url }) {
    const response = await axios.get(csv_url, { responseType: "arraybuffer" });
    const buffer = Buffer.from(response.data);
    const filename = String(csv_url || "").split("?")[0];
    const parsed = await parseSheetBuffer({ buffer, filename });
    if (parsed.error) {
        return { error: parsed.error, rows: [] };
    }
    const columnError = requirePhoneColumn(parsed.rows);
    if (columnError) return { error: columnError, rows: [] };
    return { rows: parsed.rows };
}

async function recordsFromRequestBody(body = {}) {
    if (Array.isArray(body.rows) && body.rows.length) {
        return { rows: body.rows };
    }
    if (body.file_base64) {
        const buffer = Buffer.from(String(body.file_base64), "base64");
        const parsed = await parseSheetBuffer({ buffer, filename: body.filename || "" });
        if (parsed.error) return parsed;
        const columnError = requirePhoneColumn(parsed.rows);
        return columnError ? { error: columnError, rows: [] } : parsed;
    }
    if (body.csv_url || body.sheet_url) {
        return fetchCsvRecords({ csv_url: body.csv_url || body.sheet_url });
    }
    return { error: "Provide csv_url, file_base64, or rows", rows: [] };
}

/**
 * Normalize contact import rows (name, phone, email, notes) from an Excel / CSV sheet.
 * Row numbers are the row numbers the client sees in the sheet (row 1 is the heading).
 */
function normalizeContactImportRows(records) {
    const seen = new Map();
    const valid = [];
    const invalid_rows = [];
    const duplicate_rows = [];
    let skipped_invalid = 0;
    let skipped_duplicate = 0;
    let no_name = 0;
    let no_email = 0;

    for (let index = 0; index < (records || []).length; index++) {
        const normalized = normalizeRecord(records[index]);
        const row = index + 2;
        const name = String(pickField(normalized, NAME_HEADERS) || "").slice(0, 256) || null;
        const emailRaw = String(pickField(normalized, EMAIL_HEADERS) || "");
        const email = emailRaw && emailRaw.length <= 48 ? emailRaw : null;
        const notes = String(pickField(normalized, NOTES_HEADERS) || "").slice(0, 512) || null;
        const phoneRaw = pickField(normalized, PHONE_HEADERS);
        const { phone, reason } = cleanPhone(phoneRaw);

        if (!phone) {
            skipped_invalid += 1;
            if (invalid_rows.length < LIST_LIMIT) invalid_rows.push({ row, name, phone: String(phoneRaw ?? ""), reason });
            continue;
        }
        if (seen.has(phone)) {
            skipped_duplicate += 1;
            if (duplicate_rows.length < LIST_LIMIT) duplicate_rows.push({ row, name, phone, same_as_row: seen.get(phone) });
            continue;
        }
        seen.set(phone, row);
        if (!name) no_name += 1;
        if (!email) no_email += 1;
        valid.push({ name, email, phone, notes });
    }

    return {
        valid,
        skipped_invalid,
        skipped_duplicate,
        invalid_samples: invalid_rows.slice(0, 10),
        invalid_rows,
        duplicate_rows,
        no_name,
        no_email,
    };
}

/**
 * Normalize send Excel rows: phone + var_1..var_N + optional media_url.
 */
function normalizeSendImportRows(records, { variableCount = 0, requireMedia = false } = {}) {
    const seen = new Set();
    const valid = [];
    const invalid_rows = [];
    let skipped_invalid = 0;
    let skipped_duplicate = 0;

    for (let index = 0; index < (records || []).length; index++) {
        const normalized = normalizeRecord(records[index]);
        const row = index + 2;
        const phoneRaw = pickField(normalized, PHONE_HEADERS);
        const { phone, reason } = cleanPhone(phoneRaw);
        if (!phone) {
            skipped_invalid += 1;
            if (invalid_rows.length < LIST_LIMIT) invalid_rows.push({ row, phone: String(phoneRaw ?? ""), reason });
            continue;
        }
        if (seen.has(phone)) {
            skipped_duplicate += 1;
            continue;
        }
        seen.add(phone);

        const vars = [];
        for (let i = 1; i <= variableCount; i++) {
            const key = `var_${i}`;
            const alt = String(i);
            vars.push(normalized[key] ?? normalized[`body_${i}`] ?? normalized[alt] ?? "");
        }

        const media_url = normalized.media_url || normalized.header_url || normalized.image_url || null;
        if (requireMedia && !media_url) {
            skipped_invalid += 1;
            if (invalid_rows.length < LIST_LIMIT) invalid_rows.push({ row, phone, reason: "Missing media_url" });
            continue;
        }

        valid.push({
            phone,
            name: pickField(normalized, NAME_HEADERS) || null,
            vars,
            media_url,
        });
    }

    return { valid, skipped_invalid, skipped_duplicate, invalid_samples: invalid_rows.slice(0, 10), invalid_rows };
}

function buildSampleCsv({ columns, exampleRow }) {
    const header = columns.join(",");
    const example = columns.map((col) => {
        const value = exampleRow?.[col] ?? "";
        const text = String(value);
        if (text.includes(",") || text.includes('"')) {
            return `"${text.replace(/"/g, '""')}"`;
        }
        return text;
    });
    return `${header}\n${example.join(",")}\n`;
}

module.exports = {
    fetchCsvRecords,
    recordsFromRequestBody,
    parseCsvText,
    normalizeContactImportRows,
    normalizeSendImportRows,
    buildSampleCsv,
    normalizeCsvHeader,
};

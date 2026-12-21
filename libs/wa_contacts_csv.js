const axios = require("axios");
const { parse } = require("csv-parse/sync");
const { normalizeIndianPhone } = require("../utils");
const { parseSheetBuffer } = require("./wa_sheet");

function normalizeCsvHeader(header) {
    return String(header || "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, "_");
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
    return { rows: parsed.rows };
}

async function recordsFromRequestBody(body = {}) {
    if (Array.isArray(body.rows) && body.rows.length) {
        return { rows: body.rows };
    }
    if (body.file_base64) {
        const buffer = Buffer.from(String(body.file_base64), "base64");
        return parseSheetBuffer({ buffer, filename: body.filename || "" });
    }
    if (body.csv_url || body.sheet_url) {
        return fetchCsvRecords({ csv_url: body.csv_url || body.sheet_url });
    }
    return { error: "Provide csv_url, file_base64, or rows", rows: [] };
}

/**
 * Normalize contact import rows: name, phone, notes.
 * Returns { valid, skipped_invalid, skipped_duplicate, invalid_samples }
 */
function normalizeContactImportRows(records) {
    const seen = new Set();
    const valid = [];
    const skipped_invalid = [];
    const skipped_duplicate = [];
    const invalid_samples = [];

    for (let index = 0; index < (records || []).length; index++) {
        const raw = records[index] || {};
        const normalized = {};
        Object.entries(raw).forEach(([key, value]) => {
            normalized[normalizeCsvHeader(key)] = typeof value === "string" ? value.trim() : value;
        });

        const name = normalized.name || normalized.full_name || null;
        const email = normalized.email || null;
        const notes = normalized.notes || normalized.note || null;
        const phoneRaw = normalized.phone || normalized.mobile || normalized.number || "";
        const { phone, error } = normalizeIndianPhone(phoneRaw);

        if (error || !phone) {
            skipped_invalid.push({ row: index + 1, phone: phoneRaw, reason: error || "Invalid Phone" });
            if (invalid_samples.length < 10) {
                invalid_samples.push({ row: index + 1, phone: String(phoneRaw), reason: error || "Invalid Phone" });
            }
            continue;
        }

        if (seen.has(phone)) {
            skipped_duplicate.push({ row: index + 1, phone });
            continue;
        }
        seen.add(phone);
        valid.push({ name, email, phone, notes });
    }

    return {
        valid,
        skipped_invalid: skipped_invalid.length,
        skipped_duplicate: skipped_duplicate.length,
        invalid_samples,
    };
}

/**
 * Normalize send Excel rows: phone + var_1..var_N + optional media_url.
 */
function normalizeSendImportRows(records, { variableCount = 0, requireMedia = false } = {}) {
    const seen = new Set();
    const valid = [];
    let skipped_invalid = 0;
    let skipped_duplicate = 0;
    const invalid_samples = [];

    for (let index = 0; index < (records || []).length; index++) {
        const raw = records[index] || {};
        const normalized = {};
        Object.entries(raw).forEach(([key, value]) => {
            normalized[normalizeCsvHeader(key)] = typeof value === "string" ? value.trim() : value;
        });

        const phoneRaw = normalized.phone || normalized.mobile || normalized.number || "";
        const { phone, error } = normalizeIndianPhone(phoneRaw);
        if (error || !phone) {
            skipped_invalid += 1;
            if (invalid_samples.length < 10) {
                invalid_samples.push({ row: index + 1, phone: String(phoneRaw), reason: error || "Invalid Phone" });
            }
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
            if (invalid_samples.length < 10) {
                invalid_samples.push({ row: index + 1, phone, reason: "Missing media_url" });
            }
            continue;
        }

        valid.push({
            phone,
            name: normalized.name || null,
            vars,
            media_url,
        });
    }

    return { valid, skipped_invalid, skipped_duplicate, invalid_samples };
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

const ExcelJS = require("exceljs");
const { parse } = require("csv-parse/sync");
const { normalizeHeader } = require("./wa_phone");

function looksLikeXlsx(buffer, filename = "") {
    const name = String(filename || "").toLowerCase();
    if (name.endsWith(".xlsx") || name.endsWith(".xls")) return true;
    return Buffer.isBuffer(buffer) && buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

// The old Excel 97-2003 (.xls) format cannot be read; ask for .xlsx or CSV instead.
function looksLikeOldXls(buffer) {
    return (
        Buffer.isBuffer(buffer) &&
        buffer.length >= 4 &&
        buffer[0] === 0xd0 &&
        buffer[1] === 0xcf &&
        buffer[2] === 0x11 &&
        buffer[3] === 0xe0
    );
}

// Excel in some regions saves CSV with ";" or tab instead of ",". Pick the one used on the first line.
function detectDelimiter(text) {
    const firstLine = text.split(/\r?\n/)[0] || "";
    const counts = [",", ";", "\t"].map((delimiter) => [delimiter, firstLine.split(delimiter).length - 1]);
    counts.sort((a, b) => b[1] - a[1]);
    return counts[0][1] > 0 ? counts[0][0] : ",";
}

// A cell can hold text, a number, a formula ({ formula, result }), a link or rich text.
function cellText(raw) {
    if (raw == null) return "";
    if (typeof raw !== "object") return String(raw).trim();
    if (raw instanceof Date) return raw.toISOString().slice(0, 10);
    if (raw.result != null) return cellText(raw.result);
    if (raw.text != null) return cellText(raw.text);
    if (Array.isArray(raw.richText))
        return raw.richText
            .map((part) => part.text)
            .join("")
            .trim();
    return "";
}

function parseCsvBuffer(buffer) {
    const text = Buffer.isBuffer(buffer) ? buffer.toString("utf8") : String(buffer || "");
    return parse(text, {
        bom: true,
        delimiter: detectDelimiter(text.replace(/^\uFEFF/, "")),
        columns: (header) => header.map(normalizeHeader),
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true,
    });
}

async function parseXlsxBuffer(buffer) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.worksheets[0];
    if (!sheet) return [];
    const headerRow = sheet.getRow(1);
    const headers = [];
    headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        headers[colNumber] = normalizeHeader(cellText(cell.value));
    });
    const rows = [];
    sheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return;
        const record = {};
        let hasValue = false;
        headers.forEach((header, colNumber) => {
            if (!header) return;
            const value = cellText(row.getCell(colNumber).value);
            record[header] = value;
            if (value) hasValue = true;
        });
        if (hasValue) rows.push(record);
    });
    return rows;
}

async function parseSheetBuffer({ buffer, filename = "" }) {
    if (!buffer || !buffer.length) {
        return { error: "Sheet is empty", rows: [] };
    }
    if (looksLikeOldXls(buffer)) {
        return {
            error: "This is an old Excel file (.xls). Open it in Excel, choose Save As, pick Excel Workbook (.xlsx) or CSV, and upload that",
            rows: [],
        };
    }
    try {
        const rows = looksLikeXlsx(buffer, filename) ? await parseXlsxBuffer(buffer) : parseCsvBuffer(buffer);
        if (!rows.length) return { error: "The file has headings but no people below them", rows: [] };
        return { rows };
    } catch (error) {
        return { error: "Could not read this file. Please upload an Excel (.xlsx) or CSV file", rows: [] };
    }
}

async function buildXlsxBuffer({ columns, rows, sheetName = "Contacts" }) {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(sheetName);
    sheet.addRow(columns);
    for (const row of rows || []) {
        sheet.addRow(columns.map((column) => row?.[column] ?? ""));
    }
    return workbook.xlsx.writeBuffer();
}

module.exports = {
    looksLikeXlsx,
    parseCsvBuffer,
    parseXlsxBuffer,
    parseSheetBuffer,
    buildXlsxBuffer,
};

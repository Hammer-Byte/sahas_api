const ExcelJS = require("exceljs");
const { parse } = require("csv-parse/sync");

function looksLikeXlsx(buffer, filename = "") {
    const name = String(filename || "").toLowerCase();
    if (name.endsWith(".xlsx") || name.endsWith(".xls")) return true;
    return Buffer.isBuffer(buffer) && buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

function parseCsvBuffer(buffer) {
    const text = Buffer.isBuffer(buffer) ? buffer.toString("utf8") : String(buffer || "");
    return parse(text, {
        columns: true,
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
        headers[colNumber] = String(cell.value || "")
            .trim()
            .toLowerCase()
            .replace(/\s+/g, "_");
    });
    const rows = [];
    sheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return;
        const record = {};
        let hasValue = false;
        headers.forEach((header, colNumber) => {
            if (!header) return;
            const raw = row.getCell(colNumber).value;
            const value = raw == null ? "" : String(typeof raw === "object" && raw.text ? raw.text : raw).trim();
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
    try {
        const rows = looksLikeXlsx(buffer, filename) ? await parseXlsxBuffer(buffer) : parseCsvBuffer(buffer);
        if (!rows.length) return { error: "Sheet Has No Records", rows: [] };
        return { rows };
    } catch (error) {
        return { error: "Could not read sheet", rows: [] };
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

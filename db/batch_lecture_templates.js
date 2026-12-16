const { executeSQLQueryParameterized } = require("../libs/db");
const { logger } = require("sahas_utils");

/** Global time-only timetable templates (schema via libs/db.js CREATE + prod ALTER). */

function getGlobalTemplates({ type = null, activeOnly = true } = {}) {
    const params = [];
    let sql = `SELECT * FROM BATCH_LECTURE_TEMPLATES WHERE 1=1`;
    if (activeOnly) sql += ` AND active = TRUE`;
    if (type) {
        sql += ` AND type = ?`;
        params.push(String(type).toUpperCase());
    }
    sql += ` ORDER BY type ASC, title ASC, id DESC`;
    return executeSQLQueryParameterized(sql, params).catch((error) => {
        logger.error(`getGlobalTemplates: ${error}`);
        return [];
    });
}

function getTemplateById({ id }) {
    return executeSQLQueryParameterized(`SELECT * FROM BATCH_LECTURE_TEMPLATES WHERE id = ?`, [id])
        .then((rows) => (rows?.length ? rows[0] : null))
        .catch((error) => {
            logger.error(`getTemplateById: ${error}`);
            return null;
        });
}

function getTemplateSlots({ template_id }) {
    return executeSQLQueryParameterized(
        `SELECT id, template_id, weekday, lecture_number, start_time, end_time, created_on, updated_at
         FROM BATCH_LECTURE_TEMPLATE_SLOTS
         WHERE template_id = ?
         ORDER BY
           CASE WHEN weekday IS NULL THEN 0 ELSE weekday END ASC,
           lecture_number ASC,
           start_time ASC`,
        [template_id],
    ).catch((error) => {
        logger.error(`getTemplateSlots: ${error}`);
        return [];
    });
}

async function getTemplateDetail({ id }) {
    const template = await getTemplateById({ id });
    if (!template) return null;
    const slots = await getTemplateSlots({ template_id: id });
    return { ...template, slots };
}

function addGlobalTemplate({ title, type, created_by = null }) {
    return executeSQLQueryParameterized(
        `INSERT INTO BATCH_LECTURE_TEMPLATES (title, type, active, created_by, updated_by)
         VALUES (?, ?, TRUE, ?, ?)`,
        [title, type, created_by, created_by],
    )
        .then((result) => result?.insertId || false)
        .catch((error) => {
            logger.error(`addGlobalTemplate: ${error}`);
            return false;
        });
}

function updateTemplateById({ id, title, type, active = true, updated_by = null }) {
    return executeSQLQueryParameterized(
        `UPDATE BATCH_LECTURE_TEMPLATES
         SET title=?, type=?, active=?, updated_by=?
         WHERE id=?`,
        [title, type, !!active, updated_by, id],
    )
        .then(() => true)
        .catch((error) => {
            logger.error(`updateTemplateById: ${error}`);
            return false;
        });
}

function deleteTemplateById({ id }) {
    return executeSQLQueryParameterized(`DELETE FROM BATCH_LECTURE_TEMPLATE_SLOTS WHERE template_id=?`, [id])
        .then(() => executeSQLQueryParameterized(`DELETE FROM BATCH_LECTURE_TEMPLATES WHERE id=?`, [id]))
        .then(() => true)
        .catch((error) => {
            logger.error(`deleteTemplateById: ${error}`);
            return false;
        });
}

async function replaceTemplateSlots({ template_id, slots = [] }) {
    try {
        await executeSQLQueryParameterized(`DELETE FROM BATCH_LECTURE_TEMPLATE_SLOTS WHERE template_id=?`, [template_id]);
        for (const slot of slots) {
            const weekday =
                slot.weekday == null || slot.weekday === "" ? null : Number(slot.weekday);
            const lecture_number = Number(slot.lecture_number);
            const start_time = slot.start_time;
            const end_time = slot.end_time;
            if (!start_time || !end_time || !Number.isFinite(lecture_number)) continue;
            await executeSQLQueryParameterized(
                `INSERT INTO BATCH_LECTURE_TEMPLATE_SLOTS
                    (template_id, weekday, lecture_number, start_time, end_time)
                 VALUES (?, ?, ?, ?, ?)`,
                [template_id, weekday, lecture_number, start_time, end_time],
            );
        }
        return true;
    } catch (error) {
        logger.error(`replaceTemplateSlots: ${error}`);
        return false;
    }
}

async function duplicateTemplate({ id, title = null, created_by = null }) {
    const detail = await getTemplateDetail({ id });
    if (!detail) return null;
    const newTitle = String(title || `${detail.title} (Copy)`).trim() || `${detail.title} (Copy)`;
    const newId = await addGlobalTemplate({
        title: newTitle,
        type: detail.type,
        created_by,
    });
    if (!newId) return null;
    const slots = (detail.slots || []).map((slot) => ({
        weekday: slot.weekday,
        lecture_number: slot.lecture_number,
        start_time: slot.start_time,
        end_time: slot.end_time,
    }));
    if (slots.length) {
        await replaceTemplateSlots({ template_id: newId, slots });
    }
    return getTemplateDetail({ id: newId });
}

module.exports = {
    getGlobalTemplates,
    getTemplateById,
    getTemplateSlots,
    getTemplateDetail,
    addGlobalTemplate,
    updateTemplateById,
    deleteTemplateById,
    replaceTemplateSlots,
    duplicateTemplate,
};

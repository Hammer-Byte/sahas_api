const { executeSQLQueryParameterized, executeSQLQueryRaw } = require("../libs/db");
const { logger } = require("sahas_utils");

function getTemplatesByBatchId({ batch_id }) {
    return executeSQLQueryParameterized(
        `SELECT * FROM BATCH_LECTURE_TEMPLATES
         WHERE batch_id = ?
         ORDER BY type ASC, title ASC, id DESC`,
        [batch_id],
    ).catch((error) => {
        logger.error(`getTemplatesByBatchId: ${error}`);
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
        `SELECT BATCH_LECTURE_TEMPLATE_SLOTS.*,
                SUBJECTS.title AS subject_title,
                USERS.full_name AS teacher_name
         FROM BATCH_LECTURE_TEMPLATE_SLOTS
         LEFT JOIN SUBJECTS ON SUBJECTS.id = BATCH_LECTURE_TEMPLATE_SLOTS.subject_id
         LEFT JOIN USERS ON USERS.id = BATCH_LECTURE_TEMPLATE_SLOTS.teacher_id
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

function addTemplate({ batch_id, title, type, created_by = null }) {
    return executeSQLQueryParameterized(
        `INSERT INTO BATCH_LECTURE_TEMPLATES (batch_id, title, type, active, created_by, updated_by)
         VALUES (?, ?, ?, TRUE, ?, ?)`,
        [batch_id, title, type, created_by, created_by],
    )
        .then((result) => result?.insertId || false)
        .catch((error) => {
            logger.error(`addTemplate: ${error}`);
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

async function ensureTemplateSlotsSchema() {
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_TEMPLATE_SLOTS MODIFY teacher_id INT NULL`);
    } catch (_error) {
        // already nullable or table missing
    }
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_TEMPLATE_SLOTS MODIFY subject_id INT NULL`);
    } catch (_error) {
        // already nullable
    }
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_TEMPLATE_SLOTS MODIFY subject VARCHAR(128) NULL`);
    } catch (_error) {
        // already nullable
    }
}

async function replaceTemplateSlots({ template_id, slots = [] }) {
    try {
        await ensureTemplateSlotsSchema();
        await executeSQLQueryParameterized(`DELETE FROM BATCH_LECTURE_TEMPLATE_SLOTS WHERE template_id=?`, [template_id]);
        for (const slot of slots) {
            await executeSQLQueryParameterized(
                `INSERT INTO BATCH_LECTURE_TEMPLATE_SLOTS
                    (template_id, weekday, lecture_number, start_time, end_time, subject, subject_id, teacher_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    template_id,
                    slot.weekday == null || slot.weekday === "" ? null : Number(slot.weekday),
                    Number(slot.lecture_number),
                    slot.start_time,
                    slot.end_time,
                    slot.subject != null ? String(slot.subject).trim() || null : null,
                    slot.subject_id || null,
                    slot.teacher_id != null && slot.teacher_id !== "" ? Number(slot.teacher_id) : null,
                ],
            );
        }
        return true;
    } catch (error) {
        logger.error(`replaceTemplateSlots: ${error}`);
        return false;
    }
}

module.exports = {
    getTemplatesByBatchId,
    getTemplateById,
    getTemplateSlots,
    getTemplateDetail,
    addTemplate,
    updateTemplateById,
    deleteTemplateById,
    replaceTemplateSlots,
};

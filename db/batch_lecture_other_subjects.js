const { executeSQLQueryParameterized, executeSQLQueryRaw } = require("../libs/db");
const { logger } = require("sahas_utils");

let otherSubjectsSchemaReady = false;

const SEED_TITLES = ["Handwriting Practice", "Exam Preparation"];

async function ensureOtherSubjectsSchema() {
    if (otherSubjectsSchemaReady) return true;
    try {
        await executeSQLQueryRaw(`CREATE TABLE IF NOT EXISTS BATCH_LECTURE_OTHER_SUBJECTS (
            id INT AUTO_INCREMENT PRIMARY KEY,
            title VARCHAR(128) NOT NULL UNIQUE,
            active BOOLEAN NOT NULL DEFAULT TRUE,
            created_by INT NULL,
            updated_by INT NULL,
            created_on DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )`);
    } catch (error) {
        logger.error(`ensureOtherSubjectsSchema create: ${error}`);
    }
    for (const title of SEED_TITLES) {
        try {
            await executeSQLQueryParameterized(
                `INSERT IGNORE INTO BATCH_LECTURE_OTHER_SUBJECTS (title, active) VALUES (?, TRUE)`,
                [title],
            );
        } catch (error) {
            logger.error(`ensureOtherSubjectsSchema seed ${title}: ${error}`);
        }
    }
    otherSubjectsSchemaReady = true;
    return true;
}

function getOtherSubjects({ activeOnly = true } = {}) {
    return ensureOtherSubjectsSchema()
        .then(() => {
            let sql = `SELECT * FROM BATCH_LECTURE_OTHER_SUBJECTS WHERE 1=1`;
            if (activeOnly) sql += ` AND active = TRUE`;
            sql += ` ORDER BY title ASC, id ASC`;
            return executeSQLQueryParameterized(sql, []);
        })
        .catch((error) => {
            logger.error(`getOtherSubjects: ${error}`);
            return [];
        });
}

function getOtherSubjectById({ id }) {
    return ensureOtherSubjectsSchema()
        .then(() =>
            executeSQLQueryParameterized(`SELECT * FROM BATCH_LECTURE_OTHER_SUBJECTS WHERE id = ?`, [id]),
        )
        .then((rows) => (rows?.length ? rows[0] : null))
        .catch((error) => {
            logger.error(`getOtherSubjectById: ${error}`);
            return null;
        });
}

function getOtherSubjectByTitle({ title }) {
    const cleaned = String(title || "").trim();
    if (!cleaned) return Promise.resolve(null);
    return ensureOtherSubjectsSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `SELECT * FROM BATCH_LECTURE_OTHER_SUBJECTS WHERE title = ?`,
                [cleaned],
            ),
        )
        .then((rows) => (rows?.length ? rows[0] : null))
        .catch((error) => {
            logger.error(`getOtherSubjectByTitle: ${error}`);
            return null;
        });
}

function addOtherSubject({ title, active = true, created_by = null }) {
    const cleaned = String(title || "").trim();
    if (!cleaned) return Promise.resolve(false);
    return ensureOtherSubjectsSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `INSERT INTO BATCH_LECTURE_OTHER_SUBJECTS (title, active, created_by, updated_by)
                 VALUES (?, ?, ?, ?)`,
                [cleaned.slice(0, 128), !!active, created_by, created_by],
            ),
        )
        .then((result) => result?.insertId || false)
        .catch((error) => {
            logger.error(`addOtherSubject: ${error}`);
            return false;
        });
}

function updateOtherSubjectById({ id, title, active = true, updated_by = null }) {
    const cleaned = String(title || "").trim();
    if (!cleaned) return Promise.resolve(false);
    return ensureOtherSubjectsSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `UPDATE BATCH_LECTURE_OTHER_SUBJECTS
                 SET title=?, active=?, updated_by=?
                 WHERE id=?`,
                [cleaned.slice(0, 128), !!active, updated_by, id],
            ),
        )
        .then(() => true)
        .catch((error) => {
            logger.error(`updateOtherSubjectById: ${error}`);
            return false;
        });
}

function deleteOtherSubjectById({ id }) {
    return ensureOtherSubjectsSchema()
        .then(() =>
            executeSQLQueryParameterized(`DELETE FROM BATCH_LECTURE_OTHER_SUBJECTS WHERE id = ?`, [id]),
        )
        .then(() => true)
        .catch((error) => {
            logger.error(`deleteOtherSubjectById: ${error}`);
            return false;
        });
}

module.exports = {
    ensureOtherSubjectsSchema,
    getOtherSubjects,
    getOtherSubjectById,
    getOtherSubjectByTitle,
    addOtherSubject,
    updateOtherSubjectById,
    deleteOtherSubjectById,
};

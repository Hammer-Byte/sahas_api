const { executeSQLQueryParameterized, executeSQLQueryRaw } = require("../libs/db");
const { logger } = require("sahas_utils");
const { ensureOtherSubjectsSchema } = require("./batch_lecture_other_subjects");

let lectureSubjectIdReady = false;
let externalTeacherSchemaReady = false;
let otherSubjectColumnReady = false;
let nullableTeacherReady = false;
let homeworkSchemaReady = false;

async function ensureLectureSubjectIdColumn() {
    if (lectureSubjectIdReady) return true;
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURES ADD COLUMN subject_id INT NULL`);
    } catch (error) {
        const message = String(error?.message || error || "");
        if (!/Duplicate column name/i.test(message)) {
            logger.error(`ensureLectureSubjectIdColumn: ${error}`);
        }
    }
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURES ADD INDEX idx_batch_lectures_subject (subject_id)`);
    } catch (_error) {
        // index may already exist
    }
    lectureSubjectIdReady = true;
    return true;
}

async function ensureOtherSubjectIdColumn() {
    if (otherSubjectColumnReady) return true;
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURES ADD COLUMN other_subject_id INT NULL`);
    } catch (error) {
        const message = String(error?.message || error || "");
        if (!/Duplicate column name/i.test(message)) {
            logger.error(`ensureOtherSubjectIdColumn: ${error}`);
        }
    }
    try {
        await executeSQLQueryRaw(
            `ALTER TABLE BATCH_LECTURES ADD INDEX idx_batch_lectures_other_subject (other_subject_id)`,
        );
    } catch (_error) {
        // index may already exist
    }
    otherSubjectColumnReady = true;
    return true;
}

async function ensureNullableTeacherId() {
    if (nullableTeacherReady) return true;
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURES MODIFY teacher_id INT NULL`);
    } catch (error) {
        const message = String(error?.message || error || "");
        // Ignore if already nullable or column missing (fresh CREATE already NULL)
        if (!/Unknown column|check that column/i.test(message)) {
            logger.error(`ensureNullableTeacherId: ${error}`);
        }
    }
    nullableTeacherReady = true;
    return true;
}

async function ensureExternalTeacherColumns() {
    if (externalTeacherSchemaReady) return true;
    const columns = [
        ["external_teacher_name", "VARCHAR(128) NULL"],
        ["external_teacher_topic", "TEXT NULL"],
        ["external_teacher_topic_taught", "TEXT NULL"],
    ];
    for (const [name, def] of columns) {
        try {
            await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURES ADD COLUMN ${name} ${def}`);
        } catch (error) {
            const message = String(error?.message || error || "");
            if (!/Duplicate column name/i.test(message)) {
                logger.error(`ensureExternalTeacherColumns ${name}: ${error}`);
            }
        }
    }
    externalTeacherSchemaReady = true;
    return true;
}

function normalizeExternalText(value, { maxLen = null } = {}) {
    if (value == null) return null;
    let text = String(value).trim();
    if (!text) return null;
    if (maxLen != null && text.length > maxLen) text = text.slice(0, maxLen);
    return text;
}

function parseDueDate(value) {
    if (value == null || value === "") return null;
    const raw = String(value).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return undefined; // invalid
    return raw;
}

async function ensureHomeworkSchema() {
    if (homeworkSchemaReady) return true;
    try {
        await executeSQLQueryRaw(
            `CREATE TABLE IF NOT EXISTS BATCH_LECTURE_HOMEWORKS (
                id INT AUTO_INCREMENT PRIMARY KEY,
                lecture_id INT NOT NULL,
                work_text TEXT NOT NULL,
                tentative_minutes INT NULL,
                due_date DATE NULL,
                created_by INT NULL,
                updated_by INT NULL,
                created_on DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_batch_lecture_homeworks_lecture (lecture_id)
            )`,
        );
    } catch (error) {
        logger.error(`ensureHomeworkSchema create homeworks: ${error}`);
    }
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_HOMEWORKS ADD COLUMN due_date DATE NULL`);
    } catch (error) {
        const message = String(error?.message || error || "");
        if (!/Duplicate column name/i.test(message)) {
            logger.error(`ensureHomeworkSchema due_date: ${error}`);
        }
    }
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_HW_STATUS ADD COLUMN homework_id INT NULL`);
    } catch (error) {
        const message = String(error?.message || error || "");
        if (!/Duplicate column name/i.test(message)) {
            logger.error(`ensureHomeworkSchema status col: ${error}`);
        }
    }
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_HW_STATUS ADD COLUMN attachment_url VARCHAR(512) NULL`);
    } catch (error) {
        const message = String(error?.message || error || "");
        if (!/Duplicate column name/i.test(message)) {
            logger.error(`ensureHomeworkSchema attachment_url: ${error}`);
        }
    }
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_HW_STATUS ADD COLUMN student_comment TEXT NULL`);
    } catch (error) {
        const message = String(error?.message || error || "");
        if (!/Duplicate column name/i.test(message)) {
            logger.error(`ensureHomeworkSchema student_comment: ${error}`);
        }
    }
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_HW_HISTORY ADD COLUMN homework_id INT NULL`);
    } catch (error) {
        const message = String(error?.message || error || "");
        if (!/Duplicate column name/i.test(message)) {
            logger.error(`ensureHomeworkSchema history col: ${error}`);
        }
    }
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_HW_STATUS ADD INDEX idx_lecture_hw_homework (homework_id)`);
    } catch (_error) {
        // exists
    }
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_HW_HISTORY ADD INDEX idx_lecture_hw_history_homework (homework_id)`);
    } catch (_error) {
        // exists
    }

    // Migrate legacy lecture.homework_given into BATCH_LECTURE_HOMEWORKS once
    try {
        const legacy = await executeSQLQueryParameterized(
            `SELECT id, homework_given, homework_tentative_minutes, created_by
             FROM BATCH_LECTURES
             WHERE homework_given IS NOT NULL
               AND TRIM(homework_given) <> ''
               AND id NOT IN (SELECT lecture_id FROM BATCH_LECTURE_HOMEWORKS)`,
            [],
        );
        for (const row of legacy || []) {
            const insert = await executeSQLQueryParameterized(
                `INSERT INTO BATCH_LECTURE_HOMEWORKS (lecture_id, work_text, tentative_minutes, created_by, updated_by)
                 VALUES (?, ?, ?, ?, ?)`,
                [row.id, row.homework_given, row.homework_tentative_minutes, row.created_by, row.created_by],
            );
            const homework_id = insert?.insertId;
            if (homework_id) {
                await executeSQLQueryParameterized(
                    `UPDATE BATCH_LECTURE_HW_STATUS SET homework_id=? WHERE lecture_id=? AND homework_id IS NULL`,
                    [homework_id, row.id],
                );
                await executeSQLQueryParameterized(
                    `UPDATE BATCH_LECTURE_HW_HISTORY SET homework_id=? WHERE lecture_id=? AND homework_id IS NULL`,
                    [homework_id, row.id],
                );
            }
        }
    } catch (error) {
        logger.error(`ensureHomeworkSchema migrate: ${error}`);
    }

    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_HW_STATUS DROP INDEX unique_lecture_hw_user`);
    } catch (_error) {
        // may already be dropped
    }
    try {
        await executeSQLQueryRaw(
            `ALTER TABLE BATCH_LECTURE_HW_STATUS ADD UNIQUE KEY unique_homework_hw_user (homework_id, user_id)`,
        );
    } catch (_error) {
        // may already exist or null homework_ids block it
    }

    homeworkSchemaReady = true;
    return true;
}

const LECTURE_SELECT = `SELECT BATCH_LECTURES.*,
            BATCHES.title AS batch_title,
            BATCHES.branch_id,
            BATCHES.course_id AS batch_course_id,
            BRANCHES.title AS branch_title,
            TEACHER.full_name AS teacher_name,
            SUBJECTS.title AS subject_title,
            OTHER_SUBJECTS.title AS other_subject_title,
            COALESCE(OTHER_SUBJECTS.title, SUBJECTS.title, BATCH_LECTURES.subject) AS subject_display
     FROM BATCH_LECTURES
     INNER JOIN BATCHES ON BATCHES.id = BATCH_LECTURES.batch_id
     LEFT JOIN BRANCHES ON BRANCHES.id = BATCHES.branch_id
     LEFT JOIN USERS TEACHER ON TEACHER.id = BATCH_LECTURES.teacher_id
     LEFT JOIN SUBJECTS ON SUBJECTS.id = BATCH_LECTURES.subject_id
     LEFT JOIN BATCH_LECTURE_OTHER_SUBJECTS OTHER_SUBJECTS ON OTHER_SUBJECTS.id = BATCH_LECTURES.other_subject_id`;

function ensureLectureWriteSchema() {
    return ensureLectureSubjectIdColumn()
        .then(() => ensureExternalTeacherColumns())
        .then(() => ensureOtherSubjectIdColumn())
        .then(() => ensureNullableTeacherId())
        .then(() => ensureOtherSubjectsSchema());
}

function ensureLectureReadSchema() {
    return ensureLectureWriteSchema();
}

function getLecturesByBatchId({ batch_id, from = null, to = null }) {
    const params = [batch_id];
    let where = "BATCH_LECTURES.batch_id = ?";
    if (from) {
        where += " AND BATCH_LECTURES.lecture_date >= ?";
        params.push(from);
    }
    if (to) {
        where += " AND BATCH_LECTURES.lecture_date <= ?";
        params.push(to);
    }
    return ensureLectureReadSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `${LECTURE_SELECT}
                 WHERE ${where}
                 ORDER BY BATCH_LECTURES.lecture_date ASC, BATCH_LECTURES.start_time ASC, BATCH_LECTURES.lecture_number ASC`,
                params,
            ),
        )
        .catch((error) => {
            logger.error(`getLecturesByBatchId: ${error}`);
            return [];
        });
}

function getLectureById({ id }) {
    return ensureLectureReadSchema()
        .then(() => executeSQLQueryParameterized(`${LECTURE_SELECT} WHERE BATCH_LECTURES.id = ?`, [id]))
        .then((rows) => (rows?.length ? rows[0] : null))
        .catch((error) => {
            logger.error(`getLectureById: ${error}`);
            return null;
        });
}

function getLecturesByTeacherId({ teacher_id, from = null, to = null, date = null }) {
    const params = [teacher_id];
    let where = "BATCH_LECTURES.teacher_id = ?";
    if (date) {
        where += " AND BATCH_LECTURES.lecture_date = ?";
        params.push(date);
    } else {
        if (from) {
            where += " AND BATCH_LECTURES.lecture_date >= ?";
            params.push(from);
        }
        if (to) {
            where += " AND BATCH_LECTURES.lecture_date <= ?";
            params.push(to);
        }
    }
    return ensureLectureReadSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `${LECTURE_SELECT}
                 WHERE ${where}
                 ORDER BY BATCH_LECTURES.lecture_date ASC, BATCH_LECTURES.start_time ASC, BATCH_LECTURES.lecture_number ASC`,
                params,
            ),
        )
        .catch((error) => {
            logger.error(`getLecturesByTeacherId: ${error}`);
            return [];
        });
}

function getLecturesByBatchIdsAndDate({ batch_ids = [], date }) {
    if (!batch_ids?.length || !date) return Promise.resolve([]);
    const placeholders = batch_ids.map(() => "?").join(",");
    return ensureLectureReadSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `${LECTURE_SELECT}
                 WHERE BATCH_LECTURES.batch_id IN (${placeholders})
                   AND BATCH_LECTURES.lecture_date = ?
                 ORDER BY BATCH_LECTURES.start_time ASC, BATCH_LECTURES.lecture_number ASC`,
                [...batch_ids, date],
            ),
        )
        .catch((error) => {
            logger.error(`getLecturesByBatchIdsAndDate: ${error}`);
            return [];
        });
}

function getLecturesByTeacherAndDate({ teacher_id, date }) {
    return getLecturesByTeacherId({ teacher_id, date });
}

function getOverlappingLectures({ batch_id, lecture_date, start_time, end_time, exclude_id = null }) {
    const params = [batch_id, lecture_date, end_time, start_time];
    let exclude = "";
    if (exclude_id != null) {
        exclude = " AND id <> ?";
        params.push(exclude_id);
    }
    return executeSQLQueryParameterized(
        `SELECT id, lecture_number, start_time, end_time, subject
         FROM BATCH_LECTURES
         WHERE batch_id = ?
           AND lecture_date = ?
           AND start_time < ?
           AND end_time > ?${exclude}`,
        params,
    ).catch((error) => {
        logger.error(`getOverlappingLectures: ${error}`);
        return [];
    });
}

function addLecture({
    batch_id,
    lecture_date,
    lecture_number,
    start_time,
    end_time,
    subject,
    subject_id = null,
    other_subject_id = null,
    teacher_id = null,
    status = "PLANNED",
    change_reason = null,
    external_teacher_name = null,
    external_teacher_topic = null,
    external_teacher_topic_taught = null,
    created_by = null,
}) {
    const resolvedTeacher =
        teacher_id != null && Number.isFinite(Number(teacher_id)) && Number(teacher_id) > 0
            ? Number(teacher_id)
            : null;
    const resolvedSubjectId =
        subject_id != null && Number.isFinite(Number(subject_id)) && Number(subject_id) > 0
            ? Number(subject_id)
            : null;
    const resolvedOtherSubjectId =
        other_subject_id != null && Number.isFinite(Number(other_subject_id)) && Number(other_subject_id) > 0
            ? Number(other_subject_id)
            : null;
    return ensureLectureWriteSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `INSERT INTO BATCH_LECTURES
                    (batch_id, lecture_date, lecture_number, start_time, end_time, subject, subject_id, other_subject_id, teacher_id,
                     status, change_reason, external_teacher_name, external_teacher_topic, external_teacher_topic_taught,
                     created_by, updated_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    batch_id,
                    lecture_date,
                    lecture_number,
                    start_time,
                    end_time,
                    subject || "TBD",
                    resolvedSubjectId,
                    resolvedOtherSubjectId,
                    resolvedTeacher,
                    status,
                    change_reason,
                    normalizeExternalText(external_teacher_name, { maxLen: 128 }),
                    normalizeExternalText(external_teacher_topic),
                    normalizeExternalText(external_teacher_topic_taught),
                    created_by,
                    created_by,
                ],
            ),
        )
        .then((result) => result?.insertId || false)
        .catch((error) => {
            logger.error(`addLecture: ${error}`);
            return false;
        });
}

function updateLecturePlanById({
    id,
    lecture_date,
    lecture_number,
    start_time,
    end_time,
    subject,
    subject_id = null,
    other_subject_id = null,
    teacher_id = null,
    external_teacher_name = null,
    external_teacher_topic = null,
    external_teacher_topic_taught = null,
    updated_by = null,
}) {
    const resolvedTeacher =
        teacher_id != null && Number.isFinite(Number(teacher_id)) && Number(teacher_id) > 0
            ? Number(teacher_id)
            : null;
    const resolvedSubjectId =
        subject_id != null && Number.isFinite(Number(subject_id)) && Number(subject_id) > 0
            ? Number(subject_id)
            : null;
    const resolvedOtherSubjectId =
        other_subject_id != null && Number.isFinite(Number(other_subject_id)) && Number(other_subject_id) > 0
            ? Number(other_subject_id)
            : null;
    return ensureLectureWriteSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `UPDATE BATCH_LECTURES
                 SET lecture_date=?, lecture_number=?, start_time=?, end_time=?, subject=?, subject_id=?, other_subject_id=?, teacher_id=?,
                     external_teacher_name=?, external_teacher_topic=?, external_teacher_topic_taught=?, updated_by=?
                 WHERE id=?`,
                [
                    lecture_date,
                    lecture_number,
                    start_time,
                    end_time,
                    subject || "TBD",
                    resolvedSubjectId,
                    resolvedOtherSubjectId,
                    resolvedTeacher,
                    normalizeExternalText(external_teacher_name, { maxLen: 128 }),
                    normalizeExternalText(external_teacher_topic),
                    normalizeExternalText(external_teacher_topic_taught),
                    updated_by,
                    id,
                ],
            ),
        )
        .then(() => true)
        .catch((error) => {
            logger.error(`updateLecturePlanById: ${error}`);
            return false;
        });
}

function updateLectureDeliveryById({
    id,
    status,
    change_reason = null,
    topic_taught = null,
    homework_given = null,
    homework_tentative_minutes = null,
    updated_by = null,
}) {
    return executeSQLQueryParameterized(
        `UPDATE BATCH_LECTURES
         SET status=?, change_reason=?, topic_taught=?, homework_given=?, homework_tentative_minutes=?, updated_by=?
         WHERE id=?`,
        [status, change_reason, topic_taught, homework_given, homework_tentative_minutes, updated_by, id],
    )
        .then(() => true)
        .catch((error) => {
            logger.error(`updateLectureDeliveryById: ${error}`);
            return false;
        });
}

function deleteLectureById({ id }) {
    return executeSQLQueryParameterized(`DELETE FROM BATCH_LECTURES WHERE id=?`, [id])
        .then(() => true)
        .catch((error) => {
            logger.error(`deleteLectureById: ${error}`);
            return false;
        });
}

function getHomeworksByLectureId({ lecture_id }) {
    return ensureHomeworkSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `SELECT * FROM BATCH_LECTURE_HOMEWORKS WHERE lecture_id=? ORDER BY id ASC`,
                [lecture_id],
            ),
        )
        .catch((error) => {
            logger.error(`getHomeworksByLectureId: ${error}`);
            return [];
        });
}

function getHomeworkById({ id }) {
    return ensureHomeworkSchema()
        .then(() => executeSQLQueryParameterized(`SELECT * FROM BATCH_LECTURE_HOMEWORKS WHERE id=?`, [id]))
        .then((rows) => (rows?.length ? rows[0] : null))
        .catch((error) => {
            logger.error(`getHomeworkById: ${error}`);
            return null;
        });
}

function addHomework({ lecture_id, work_text, tentative_minutes = null, due_date = null, created_by = null }) {
    return ensureHomeworkSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `INSERT INTO BATCH_LECTURE_HOMEWORKS (lecture_id, work_text, tentative_minutes, due_date, created_by, updated_by)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [lecture_id, work_text, tentative_minutes, due_date, created_by, created_by],
            ),
        )
        .then((result) => result?.insertId || false)
        .catch((error) => {
            logger.error(`addHomework: ${error}`);
            return false;
        });
}

function updateHwStudentSubmission({
    homework_id,
    user_id,
    attachment_url = undefined,
    student_comment = undefined,
    updated_by = null,
}) {
    return ensureHomeworkSchema().then(() => {
        const sets = [];
        const params = [];
        if (attachment_url !== undefined) {
            sets.push("attachment_url=?");
            params.push(attachment_url);
        }
        if (student_comment !== undefined) {
            sets.push("student_comment=?");
            params.push(student_comment);
        }
        if (!sets.length) return false;
        sets.push("updated_by=?");
        params.push(updated_by);
        params.push(homework_id, user_id);
        return executeSQLQueryParameterized(
            `UPDATE BATCH_LECTURE_HW_STATUS SET ${sets.join(", ")} WHERE homework_id=? AND user_id=?`,
            params,
        )
            .then((result) => (result?.affectedRows || 0) > 0)
            .catch((error) => {
                logger.error(`updateHwStudentSubmission: ${error}`);
                return false;
            });
    });
}

function getHwStatusByLectureId({ lecture_id, homework_id = null }) {
    const params = [lecture_id];
    let where = "BATCH_LECTURE_HW_STATUS.lecture_id = ?";
    if (homework_id != null) {
        where += " AND BATCH_LECTURE_HW_STATUS.homework_id = ?";
        params.push(homework_id);
    }
    return ensureHomeworkSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `SELECT BATCH_LECTURE_HW_STATUS.*, USERS.full_name, USERS.email
                 FROM BATCH_LECTURE_HW_STATUS
                 INNER JOIN USERS ON USERS.id = BATCH_LECTURE_HW_STATUS.user_id
                 WHERE ${where}
                 ORDER BY USERS.full_name ASC`,
                params,
            ),
        )
        .catch((error) => {
            logger.error(`getHwStatusByLectureId: ${error}`);
            return [];
        });
}

function getHwStatusByLectureAndUser({ lecture_id, user_id, homework_id = null }) {
    const params = [lecture_id, user_id];
    let where = "lecture_id=? AND user_id=?";
    if (homework_id != null) {
        where += " AND homework_id=?";
        params.push(homework_id);
    }
    return ensureHomeworkSchema()
        .then(() => executeSQLQueryParameterized(`SELECT * FROM BATCH_LECTURE_HW_STATUS WHERE ${where}`, params))
        .then((rows) => (rows?.length ? rows[0] : null))
        .catch((error) => {
            logger.error(`getHwStatusByLectureAndUser: ${error}`);
            return null;
        });
}

function getHwHistoryByLectureAndUser({ lecture_id, user_id, homework_id = null }) {
    const params = [lecture_id, user_id];
    let where = "BATCH_LECTURE_HW_HISTORY.lecture_id = ? AND BATCH_LECTURE_HW_HISTORY.user_id = ?";
    if (homework_id != null) {
        where += " AND BATCH_LECTURE_HW_HISTORY.homework_id = ?";
        params.push(homework_id);
    }
    return ensureHomeworkSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `SELECT BATCH_LECTURE_HW_HISTORY.*, USERS.full_name AS created_by_name
                 FROM BATCH_LECTURE_HW_HISTORY
                 LEFT JOIN USERS ON USERS.id = BATCH_LECTURE_HW_HISTORY.created_by
                 WHERE ${where}
                 ORDER BY BATCH_LECTURE_HW_HISTORY.created_on ASC, BATCH_LECTURE_HW_HISTORY.id ASC`,
                params,
            ),
        )
        .catch((error) => {
            logger.error(`getHwHistoryByLectureAndUser: ${error}`);
            return [];
        });
}

function upsertHwStatus({
    lecture_id,
    homework_id,
    user_id,
    status,
    latest_comment = null,
    updated_by = null,
}) {
    return ensureHomeworkSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `INSERT INTO BATCH_LECTURE_HW_STATUS (lecture_id, homework_id, user_id, status, latest_comment, updated_by)
                 VALUES (?, ?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE
                   lecture_id = VALUES(lecture_id),
                   status = VALUES(status),
                   latest_comment = VALUES(latest_comment),
                   updated_by = VALUES(updated_by)`,
                [lecture_id, homework_id, user_id, status, latest_comment, updated_by],
            ),
        )
        .then(() => true)
        .catch((error) => {
            logger.error(`upsertHwStatus: ${error}`);
            return false;
        });
}

function addHwHistory({ lecture_id, homework_id = null, user_id, status, comment = null, created_by = null }) {
    return ensureHomeworkSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `INSERT INTO BATCH_LECTURE_HW_HISTORY (lecture_id, homework_id, user_id, status, comment, created_by)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [lecture_id, homework_id, user_id, status, comment, created_by],
            ),
        )
        .then((result) => result?.insertId || false)
        .catch((error) => {
            logger.error(`addHwHistory: ${error}`);
            return false;
        });
}

async function ensurePendingHwForActiveStudents({ lecture_id, batch_id, homework_id = null, updated_by = null }) {
    try {
        await ensureHomeworkSchema();
        const { getBatchUserIds } = require("./batches");
        let targetHomeworkId = homework_id;
        if (!targetHomeworkId) {
            const homeworks = await getHomeworksByLectureId({ lecture_id });
            targetHomeworkId = homeworks?.[0]?.id || null;
        }
        if (!targetHomeworkId) return false;
        const user_ids = await getBatchUserIds({ batch_id, include_left: false });
        for (const user_id of user_ids || []) {
            await executeSQLQueryParameterized(
                `INSERT IGNORE INTO BATCH_LECTURE_HW_STATUS (lecture_id, homework_id, user_id, status, updated_by)
                 VALUES (?, ?, ?, 'PENDING', ?)`,
                [lecture_id, targetHomeworkId, user_id, updated_by],
            );
        }
        return true;
    } catch (error) {
        logger.error(`ensurePendingHwForActiveStudents: ${error}`);
        return false;
    }
}

let punishmentSchemaReady = false;

async function ensurePunishmentSchema() {
    if (punishmentSchemaReady) return true;
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_PUNISHMENTS ADD COLUMN teacher_note TEXT NULL`);
    } catch (error) {
        if (!/Duplicate column name/i.test(String(error?.message || error || ""))) {
            // ignore
        }
    }
    try {
        await executeSQLQueryRaw(`ALTER TABLE BATCH_LECTURE_PUNISHMENTS ADD COLUMN due_date DATE NULL`);
    } catch (error) {
        if (!/Duplicate column name/i.test(String(error?.message || error || ""))) {
            logger.error(`ensurePunishmentSchema due_date: ${error}`);
        }
    }
    punishmentSchemaReady = true;
    return true;
}

function getPunishmentsByLectureId({ lecture_id }) {
    return ensurePunishmentSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `SELECT BATCH_LECTURE_PUNISHMENTS.*, USERS.full_name, USERS.email
                 FROM BATCH_LECTURE_PUNISHMENTS
                 INNER JOIN USERS ON USERS.id = BATCH_LECTURE_PUNISHMENTS.user_id
                 WHERE BATCH_LECTURE_PUNISHMENTS.lecture_id = ?
                 ORDER BY BATCH_LECTURE_PUNISHMENTS.created_on DESC`,
                [lecture_id],
            ),
        )
        .catch((error) => {
            logger.error(`getPunishmentsByLectureId: ${error}`);
            return [];
        });
}

function getPunishmentById({ id }) {
    return ensurePunishmentSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `SELECT BATCH_LECTURE_PUNISHMENTS.*,
                        USERS.full_name,
                        BATCH_LECTURES.batch_id,
                        BATCH_LECTURES.lecture_date,
                        BATCH_LECTURES.lecture_number,
                        BATCH_LECTURES.subject,
                        BATCH_LECTURES.teacher_id,
                        TEACHER.full_name AS teacher_name,
                        BATCHES.title AS batch_title
                 FROM BATCH_LECTURE_PUNISHMENTS
                 INNER JOIN USERS ON USERS.id = BATCH_LECTURE_PUNISHMENTS.user_id
                 INNER JOIN BATCH_LECTURES ON BATCH_LECTURES.id = BATCH_LECTURE_PUNISHMENTS.lecture_id
                 INNER JOIN BATCHES ON BATCHES.id = BATCH_LECTURES.batch_id
                 LEFT JOIN USERS TEACHER ON TEACHER.id = BATCH_LECTURES.teacher_id
                 WHERE BATCH_LECTURE_PUNISHMENTS.id = ?`,
                [id],
            ),
        )
        .then((rows) => (rows?.length ? rows[0] : null))
        .catch((error) => {
            logger.error(`getPunishmentById: ${error}`);
            return null;
        });
}

function getPunishmentsFiltered({
    teacher_id = null,
    batch_id = null,
    batch_ids = null,
    status = null,
    user_id = null,
}) {
    const params = [];
    const where = [];
    if (teacher_id != null) {
        where.push("BATCH_LECTURES.teacher_id = ?");
        params.push(teacher_id);
    }
    if (batch_id != null) {
        where.push("BATCH_LECTURES.batch_id = ?");
        params.push(batch_id);
    }
    if (Array.isArray(batch_ids) && batch_ids.length) {
        where.push(`BATCH_LECTURES.batch_id IN (${batch_ids.map(() => "?").join(",")})`);
        params.push(...batch_ids.map((id) => Number(id)));
    }
    if (status) {
        where.push("BATCH_LECTURE_PUNISHMENTS.status = ?");
        params.push(status);
    }
    if (user_id != null) {
        where.push("BATCH_LECTURE_PUNISHMENTS.user_id = ?");
        params.push(user_id);
    }
    const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
    return ensurePunishmentSchema().then(() =>
        executeSQLQueryParameterized(
        `SELECT BATCH_LECTURE_PUNISHMENTS.*,
                USERS.full_name,
                BATCH_LECTURES.batch_id,
                BATCH_LECTURES.lecture_date,
                BATCH_LECTURES.lecture_number,
                BATCH_LECTURES.subject,
                BATCH_LECTURES.teacher_id,
                TEACHER.full_name AS teacher_name,
                BATCHES.title AS batch_title,
                BRANCHES.title AS branch_title
         FROM BATCH_LECTURE_PUNISHMENTS
         INNER JOIN USERS ON USERS.id = BATCH_LECTURE_PUNISHMENTS.user_id
         INNER JOIN BATCH_LECTURES ON BATCH_LECTURES.id = BATCH_LECTURE_PUNISHMENTS.lecture_id
         INNER JOIN BATCHES ON BATCHES.id = BATCH_LECTURES.batch_id
         LEFT JOIN BRANCHES ON BRANCHES.id = BATCHES.branch_id
         LEFT JOIN USERS TEACHER ON TEACHER.id = BATCH_LECTURES.teacher_id
         ${whereSql}
         ORDER BY BATCH_LECTURES.lecture_date DESC, BATCH_LECTURE_PUNISHMENTS.created_on DESC`,
            params,
        ),
    ).catch((error) => {
        logger.error(`getPunishmentsFiltered: ${error}`);
        return [];
    });
}

function addPunishment({
    lecture_id,
    user_id,
    work_text,
    tentative_minutes = null,
    due_date = null,
    status = "PENDING",
    created_by = null,
}) {
    return ensurePunishmentSchema()
        .then(() =>
            executeSQLQueryParameterized(
                `INSERT INTO BATCH_LECTURE_PUNISHMENTS
                    (lecture_id, user_id, work_text, tentative_minutes, due_date, status, created_by, updated_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [lecture_id, user_id, work_text, tentative_minutes, due_date, status, created_by, created_by],
            ),
        )
        .then((result) => result?.insertId || false)
        .catch((error) => {
            logger.error(`addPunishment: ${error}`);
            return false;
        });
}

function updatePunishmentById({
    id,
    work_text = undefined,
    tentative_minutes = undefined,
    due_date = undefined,
    status = undefined,
    teacher_note = undefined,
    student_comment = undefined,
    attachment_url = undefined,
    updated_by = null,
}) {
    return ensurePunishmentSchema().then(() => {
        const sets = [];
        const params = [];
        if (work_text !== undefined) {
            sets.push("work_text=?");
            params.push(work_text);
        }
        if (tentative_minutes !== undefined) {
            sets.push("tentative_minutes=?");
            params.push(tentative_minutes);
        }
        if (due_date !== undefined) {
            sets.push("due_date=?");
            params.push(due_date);
        }
        if (status !== undefined) {
            sets.push("status=?");
            params.push(status);
        }
        if (teacher_note !== undefined) {
            sets.push("teacher_note=?");
            params.push(teacher_note);
        }
        if (student_comment !== undefined) {
            sets.push("student_comment=?");
            params.push(student_comment);
        }
        if (attachment_url !== undefined) {
            sets.push("attachment_url=?");
            params.push(attachment_url);
        }
        sets.push("updated_by=?");
        params.push(updated_by);
        params.push(id);
        if (sets.length <= 1) return false;
        return executeSQLQueryParameterized(`UPDATE BATCH_LECTURE_PUNISHMENTS SET ${sets.join(", ")} WHERE id=?`, params)
            .then(() => true)
            .catch((error) => {
                logger.error(`updatePunishmentById: ${error}`);
                return false;
            });
    });
}

function deletePunishmentsByLectureId({ lecture_id }) {
    return executeSQLQueryParameterized(`DELETE FROM BATCH_LECTURE_PUNISHMENTS WHERE lecture_id=?`, [lecture_id]).catch((error) =>
        logger.error(`deletePunishmentsByLectureId: ${error}`),
    );
}

function deleteHwByLectureId({ lecture_id }) {
    return ensureHomeworkSchema()
        .then(() =>
            Promise.all([
                executeSQLQueryParameterized(`DELETE FROM BATCH_LECTURE_HW_HISTORY WHERE lecture_id=?`, [lecture_id]),
                executeSQLQueryParameterized(`DELETE FROM BATCH_LECTURE_HW_STATUS WHERE lecture_id=?`, [lecture_id]),
                executeSQLQueryParameterized(`DELETE FROM BATCH_LECTURE_HOMEWORKS WHERE lecture_id=?`, [lecture_id]),
            ]),
        )
        .catch((error) => logger.error(`deleteHwByLectureId: ${error}`));
}

module.exports = {
    parseDueDate,
    ensureLectureSubjectIdColumn,
    ensureExternalTeacherColumns,
    ensureOtherSubjectIdColumn,
    ensureNullableTeacherId,
    ensureLectureWriteSchema,
    ensureHomeworkSchema,
    ensurePunishmentSchema,
    getLecturesByBatchId,
    getLectureById,
    getLecturesByTeacherId,
    getLecturesByBatchIdsAndDate,
    getLecturesByTeacherAndDate,
    getOverlappingLectures,
    addLecture,
    updateLecturePlanById,
    updateLectureDeliveryById,
    deleteLectureById,
    getHomeworksByLectureId,
    getHomeworkById,
    addHomework,
    updateHwStudentSubmission,
    getHwStatusByLectureId,
    getHwStatusByLectureAndUser,
    getHwHistoryByLectureAndUser,
    upsertHwStatus,
    addHwHistory,
    ensurePendingHwForActiveStudents,
    getPunishmentsByLectureId,
    getPunishmentById,
    getPunishmentsFiltered,
    addPunishment,
    updatePunishmentById,
    deletePunishmentsByLectureId,
    deleteHwByLectureId,
};

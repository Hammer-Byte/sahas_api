const { executeSQLQueryParameterized } = require("../libs/db");
const { logger } = require("sahas_utils");
const { normalizeIndianPhone } = require("../utils");

function idList(ids) {
    return [...new Set((ids || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
}

function placeholders(count) {
    return Array.from({ length: count }, () => "?").join(",");
}

function mapStudentRow(row) {
    return {
        user_id: row.user_id,
        name: row.full_name || null,
        email: row.email || null,
        phone: row.phone || null,
        guardian_phone: row.guardian_phone || null,
        guardian_email: row.guardian_email || null,
    };
}

function fetchBatchStudents({ batch_ids }) {
    const ids = idList(batch_ids);
    if (!ids.length) return Promise.resolve([]);
    return executeSQLQueryParameterized(
        `SELECT DISTINCT USERS.id AS user_id, USERS.full_name, USERS.email, USERS.phone, USERS.guardian_phone, USERS.guardian_email
         FROM BATCH_USERS
         INNER JOIN USERS ON USERS.id = BATCH_USERS.user_id
         WHERE BATCH_USERS.batch_id IN (${placeholders(ids.length)})
           AND BATCH_USERS.is_left = 0
           AND USERS.active = 1`,
        ids,
    )
        .then((rows) => (rows || []).map(mapStudentRow))
        .catch((error) => {
            logger.error(`fetchBatchStudents: ${error}`);
            return [];
        });
}

function fetchBatchTeachers({ batch_ids }) {
    const ids = idList(batch_ids);
    if (!ids.length) return Promise.resolve([]);
    return executeSQLQueryParameterized(
        `SELECT DISTINCT USERS.id AS user_id, USERS.full_name, USERS.email, USERS.phone
         FROM USERS
         WHERE USERS.active = 1
           AND USERS.id IN (
                SELECT user_id FROM BATCH_CONTROLLERS WHERE batch_id IN (${placeholders(ids.length)})
                UNION
                SELECT teacher_id FROM BATCH_LECTURES WHERE batch_id IN (${placeholders(ids.length)}) AND teacher_id IS NOT NULL
           )`,
        [...ids, ...ids],
    )
        .then((rows) =>
            (rows || []).map((row) => ({
                user_id: row.user_id,
                name: row.full_name || null,
                email: row.email || null,
                phone: row.phone || null,
            })),
        )
        .catch((error) => {
            logger.error(`fetchBatchTeachers: ${error}`);
            return [];
        });
}

function fetchCourseStudents({ course_ids }) {
    const ids = idList(course_ids);
    if (!ids.length) return Promise.resolve([]);
    return executeSQLQueryParameterized(
        `SELECT DISTINCT USERS.id AS user_id, USERS.full_name, USERS.email, USERS.phone, USERS.guardian_phone, USERS.guardian_email
         FROM ENROLLMENTS
         INNER JOIN ENROLLMENT_COURSES ON ENROLLMENT_COURSES.enrollment_id = ENROLLMENTS.id
         INNER JOIN USERS ON USERS.id = ENROLLMENTS.user_id
         WHERE ENROLLMENT_COURSES.course_id IN (${placeholders(ids.length)})
           AND ENROLLMENTS.end_date >= NOW()
           AND USERS.active = 1`,
        ids,
    )
        .then((rows) => (rows || []).map(mapStudentRow))
        .catch((error) => {
            logger.error(`fetchCourseStudents: ${error}`);
            return [];
        });
}

function fetchRoleUsers({ role_ids }) {
    const ids = idList(role_ids);
    if (!ids.length) return Promise.resolve([]);
    return executeSQLQueryParameterized(
        `SELECT DISTINCT USERS.id AS user_id, USERS.full_name, USERS.email, USERS.phone
         FROM USER_ROLES
         INNER JOIN USERS ON USERS.id = USER_ROLES.user_id
         INNER JOIN ROLES ON ROLES.id = USER_ROLES.role_id
         WHERE USER_ROLES.role_id IN (${placeholders(ids.length)})
           AND USERS.active = 1
           AND ROLES.active = 1`,
        ids,
    )
        .then((rows) =>
            (rows || []).map((row) => ({
                user_id: row.user_id,
                name: row.full_name || null,
                email: row.email || null,
                phone: row.phone || null,
            })),
        )
        .catch((error) => {
            logger.error(`fetchRoleUsers: ${error}`);
            return [];
        });
}

function fetchAllActiveUsers() {
    return executeSQLQueryParameterized(
        `SELECT id AS user_id, full_name, email, phone, guardian_phone, guardian_email
         FROM USERS
         WHERE active = 1`,
    )
        .then((rows) => (rows || []).map(mapStudentRow))
        .catch((error) => {
            logger.error(`fetchAllActiveUsers: ${error}`);
            return [];
        });
}

function fetchUsersByIds({ user_ids }) {
    const ids = idList(user_ids);
    if (!ids.length) return Promise.resolve([]);
    return executeSQLQueryParameterized(
        `SELECT id AS user_id, full_name, email, phone, guardian_phone, guardian_email
         FROM USERS
         WHERE active = 1 AND id IN (${placeholders(ids.length)})`,
        ids,
    )
        .then((rows) => (rows || []).map(mapStudentRow))
        .catch((error) => {
            logger.error(`fetchUsersByIds: ${error}`);
            return [];
        });
}

function searchUsers({ search, limit = 20 }) {
    const term = String(search || "").trim();
    if (!term) return Promise.resolve([]);
    const like = `%${term}%`;
    return executeSQLQueryParameterized(
        `SELECT id AS user_id, full_name, email, phone, guardian_phone, guardian_email
         FROM USERS
         WHERE active = 1 AND (full_name LIKE ? OR email LIKE ? OR phone LIKE ?)
         ORDER BY id DESC
         LIMIT ?`,
        [like, like, like, Number(limit) || 20],
    )
        .then((rows) => (rows || []).map(mapStudentRow))
        .catch((error) => {
            logger.error(`searchUsers: ${error}`);
            return [];
        });
}

function listLookupBatches() {
    return executeSQLQueryParameterized(
        `SELECT id, title FROM BATCHES WHERE active = 1 ORDER BY title`,
    ).catch((error) => {
        logger.error(`listLookupBatches: ${error}`);
        return [];
    });
}

function listLookupCourses() {
    return executeSQLQueryParameterized(`SELECT id, title FROM COURSES ORDER BY title`).catch((error) => {
        logger.error(`listLookupCourses: ${error}`);
        return [];
    });
}

function listLookupRoles() {
    return executeSQLQueryParameterized(`SELECT id, title FROM ROLES WHERE active = 1 ORDER BY title`).catch((error) => {
        logger.error(`listLookupRoles: ${error}`);
        return [];
    });
}

function toGuardianRows(students) {
    return (students || []).map((student) => ({
        user_id: student.user_id,
        name: student.name ? `Guardian of ${student.name}` : "Guardian",
        email: student.guardian_email || null,
        phone: student.guardian_phone || null,
        source: "guardian",
    }));
}

function snapshotContacts(rawRows, { source = "manual" } = {}) {
    const seen = new Set();
    const valid = [];
    let skipped_missing = 0;
    let skipped_invalid = 0;
    let skipped_duplicate = 0;

    for (const row of rawRows || []) {
        const phoneRaw = row?.phone;
        if (phoneRaw == null || String(phoneRaw).trim() === "") {
            skipped_missing += 1;
            continue;
        }
        const { phone, error } = normalizeIndianPhone(phoneRaw);
        if (error || !phone) {
            skipped_invalid += 1;
            continue;
        }
        if (seen.has(phone)) {
            skipped_duplicate += 1;
            continue;
        }
        seen.add(phone);
        valid.push({
            user_id: row.user_id || null,
            name: row.name ? String(row.name).trim() : null,
            email: row.email ? String(row.email).trim() : null,
            phone,
            notes: row.notes ? String(row.notes).trim() : null,
            source: row.source || source,
        });
    }

    return {
        found: (rawRows || []).length,
        valid,
        will_save: valid.length,
        skipped_missing,
        skipped_invalid,
        skipped_duplicate,
        sample: valid.slice(0, 8),
    };
}

async function resolveGroupMembers(body = {}) {
    const created_from = String(body.created_from || "manual");
    const audience = String(body.audience || "student");
    let raw = [];
    let source = "manual";

    if (created_from === "batches") {
        if (audience === "teacher") {
            raw = await fetchBatchTeachers({ batch_ids: body.batch_ids });
            source = "teacher";
        } else {
            const students = await fetchBatchStudents({ batch_ids: body.batch_ids });
            raw = audience === "guardian" ? toGuardianRows(students) : students.map((row) => ({ ...row, source: "batch" }));
            source = audience === "guardian" ? "guardian" : "batch";
        }
    } else if (created_from === "courses") {
        const students = await fetchCourseStudents({ course_ids: body.course_ids });
        raw = audience === "guardian" ? toGuardianRows(students) : students.map((row) => ({ ...row, source: "course" }));
        source = audience === "guardian" ? "guardian" : "course";
    } else if (created_from === "roles") {
        raw = (await fetchRoleUsers({ role_ids: body.role_ids })).map((row) => ({ ...row, source: "role" }));
        source = "role";
    } else if (created_from === "all_users") {
        const users = await fetchAllActiveUsers();
        raw = audience === "guardian" ? toGuardianRows(users) : users.map((row) => ({ ...row, source: "sahas_user" }));
        source = audience === "guardian" ? "guardian" : "sahas_user";
    } else if (created_from === "sahas_search") {
        const users = await fetchUsersByIds({ user_ids: body.user_ids });
        raw = audience === "guardian" ? toGuardianRows(users) : users.map((row) => ({ ...row, source: "sahas_user" }));
        source = audience === "guardian" ? "guardian" : "sahas_user";
    } else if (created_from === "excel" || created_from === "manual") {
        raw = Array.isArray(body.rows) ? body.rows : [];
        source = created_from === "excel" ? "excel" : "manual";
    }

    return { created_from, audience, source, ...snapshotContacts(raw, { source }) };
}

function normalizeAudience({ created_from, audience }) {
    if (created_from === "roles") return "staff";
    if (created_from === "batches" && audience === "teacher") return "teacher";
    if (audience === "guardian") return "guardian";
    return "student";
}

module.exports = {
    fetchBatchStudents,
    fetchBatchTeachers,
    fetchCourseStudents,
    fetchRoleUsers,
    fetchAllActiveUsers,
    fetchUsersByIds,
    searchUsers,
    listLookupBatches,
    listLookupCourses,
    listLookupRoles,
    snapshotContacts,
    resolveGroupMembers,
    normalizeAudience,
    toGuardianRows,
};

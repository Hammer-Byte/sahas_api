const { executeSQLQueryParameterized } = require("../libs/db");
const { logger } = require("sahas_utils");
const { cleanPhone } = require("../libs/wa_phone");

// WA_CONTACTS.email is VARCHAR(48); a longer address is left out instead of failing the whole save.
const EMAIL_MAX = 48;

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

function fetchCourseTeachers({ course_ids }) {
    const ids = idList(course_ids);
    if (!ids.length) return Promise.resolve([]);
    return executeSQLQueryParameterized(`SELECT id FROM BATCHES WHERE active = 1 AND course_id IN (${placeholders(ids.length)})`, ids)
        .then((rows) => fetchBatchTeachers({ batch_ids: (rows || []).map((row) => row.id) }))
        .catch((error) => {
            logger.error(`fetchCourseTeachers: ${error}`);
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

function listLookupBranches() {
    return executeSQLQueryParameterized(`SELECT id, title FROM BRANCHES WHERE active = 1 ORDER BY title`).catch((error) => {
        logger.error(`listLookupBranches: ${error}`);
        return [];
    });
}

function listLookupCourseCategories() {
    return executeSQLQueryParameterized(`SELECT id, title FROM COURSE_CATEGORIES WHERE active = 1 ORDER BY view_index, title`).catch(
        (error) => {
            logger.error(`listLookupCourseCategories: ${error}`);
            return [];
        },
    );
}

function listLookupBatches({ branch_id } = {}) {
    const branchId = Number(branch_id);
    const filterByBranch = Number.isInteger(branchId) && branchId > 0;
    return executeSQLQueryParameterized(
        `SELECT id, title, branch_id FROM BATCHES WHERE active = 1${filterByBranch ? " AND branch_id = ?" : ""} ORDER BY title`,
        filterByBranch ? [branchId] : [],
    ).catch((error) => {
        logger.error(`listLookupBatches: ${error}`);
        return [];
    });
}

function listLookupCourses({ category_id } = {}) {
    const categoryId = Number(category_id);
    const filterByCategory = Number.isInteger(categoryId) && categoryId > 0;
    return executeSQLQueryParameterized(
        `SELECT id, title, category_id FROM COURSES${filterByCategory ? " WHERE category_id = ?" : ""} ORDER BY title`,
        filterByCategory ? [categoryId] : [],
    ).catch((error) => {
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
    const invalid_rows = [];

    for (const row of rawRows || []) {
        const phoneRaw = row?.phone;
        if (phoneRaw == null || String(phoneRaw).trim() === "") {
            skipped_missing += 1;
            continue;
        }
        const { phone, reason } = cleanPhone(phoneRaw);
        if (!phone) {
            skipped_invalid += 1;
            if (invalid_rows.length < 200) invalid_rows.push({ name: row.name || null, phone: String(phoneRaw), reason });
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
            email: row.email && String(row.email).trim().length <= EMAIL_MAX ? String(row.email).trim() : null,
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
        invalid_rows,
        sample: valid.slice(0, 8),
    };
}

const AUDIENCES = ["student", "guardian", "teacher"];

// Accepts audiences: ["student","guardian","teacher"] (several allowed) or the older single audience: "student".
function audienceList(body = {}) {
    const asked = Array.isArray(body.audiences) ? body.audiences : [body.audience || "student"];
    const clean = AUDIENCES.filter((item) => asked.map(String).includes(item));
    return clean.length ? clean : ["student"];
}

async function resolveGroupMembers(body = {}) {
    const created_from = String(body.created_from || "manual");
    const audiences = audienceList(body);
    let raw = [];
    let source = "manual";
    const kinds = {};

    if (["batches", "courses", "all_users", "sahas_search"].includes(created_from)) {
        const studentSource = { batches: "batch", courses: "course" }[created_from] || "sahas_user";
        let students = [];
        if (audiences.includes("student") || audiences.includes("guardian")) {
            if (created_from === "batches") students = await fetchBatchStudents({ batch_ids: body.batch_ids });
            else if (created_from === "courses") students = await fetchCourseStudents({ course_ids: body.course_ids });
            else if (created_from === "all_users") students = await fetchAllActiveUsers();
            else students = await fetchUsersByIds({ user_ids: body.user_ids });
        }
        if (audiences.includes("student")) {
            raw.push(...students.map((row) => ({ ...row, source: studentSource })));
            kinds.student = { source: studentSource, rows: students };
        }
        if (audiences.includes("guardian")) {
            const guardians = toGuardianRows(students);
            raw.push(...guardians);
            kinds.guardian = { source: "guardian", rows: guardians };
        }
        if (audiences.includes("teacher") && ["batches", "courses"].includes(created_from)) {
            const teachers =
                created_from === "batches"
                    ? await fetchBatchTeachers({ batch_ids: body.batch_ids })
                    : await fetchCourseTeachers({ course_ids: body.course_ids });
            raw.push(...teachers.map((row) => ({ ...row, source: "teacher" })));
            kinds.teacher = { source: "teacher", rows: teachers };
        }
        source = audiences.length === 1 && audiences[0] !== "student" ? audiences[0] : studentSource;
    } else if (created_from === "roles") {
        raw = (await fetchRoleUsers({ role_ids: body.role_ids })).map((row) => ({ ...row, source: "role" }));
        source = "role";
    } else if (created_from === "excel" || created_from === "manual") {
        raw = Array.isArray(body.rows) ? body.rows : [];
        source = created_from === "excel" ? "excel" : "manual";
    }

    const snapshot = snapshotContacts(raw, { source });
    // Per type: how many were found, how many have no phone, and how many will be saved.
    const breakdown = Object.fromEntries(
        Object.entries(kinds).map(([kind, { source: kindSource, rows }]) => [
            kind,
            {
                found: rows.length,
                no_phone: rows.filter((row) => row.phone == null || String(row.phone).trim() === "").length,
                will_save: snapshot.valid.filter((row) => row.source === kindSource).length,
            },
        ]),
    );
    return { created_from, audience: audiences[0], audiences, source, breakdown, ...snapshot };
}

// The groups table stores one audience value; a mixed group keeps the first one selected.
function normalizeAudience({ created_from, audience, audiences }) {
    if (created_from === "roles") return "staff";
    return audienceList({ audience, audiences })[0];
}

module.exports = {
    fetchBatchStudents,
    fetchBatchTeachers,
    fetchCourseStudents,
    fetchCourseTeachers,
    fetchRoleUsers,
    fetchAllActiveUsers,
    fetchUsersByIds,
    searchUsers,
    listLookupBranches,
    listLookupCourseCategories,
    listLookupBatches,
    listLookupCourses,
    listLookupRoles,
    snapshotContacts,
    resolveGroupMembers,
    normalizeAudience,
    toGuardianRows,
};

const { executeSQLQueryParameterized } = require("../libs/db");
const { logger } = require("sahas_utils");

function getBatchTestsByBatchId({ batch_id }) {
    return executeSQLQueryParameterized(
        `SELECT BATCH_TESTS.*,
                SUBJECTS.title AS subject_title,
                CREATOR.full_name AS created_by_full_name,
                (SELECT COURSE_SUBJECTS.course_id
                 FROM COURSE_SUBJECTS
                 WHERE COURSE_SUBJECTS.subject_id = BATCH_TESTS.subject_id
                 ORDER BY COURSE_SUBJECTS.id ASC
                 LIMIT 1) AS course_id,
                (SELECT COUNT(*) FROM BATCH_USERS WHERE BATCH_USERS.batch_id = BATCH_TESTS.batch_id) AS student_count,
                (SELECT COUNT(*) FROM BATCH_TEST_RECORDS WHERE BATCH_TEST_RECORDS.test_id = BATCH_TESTS.id AND BATCH_TEST_RECORDS.attendance_status = 'PRESENT') AS present_count,
                (SELECT COUNT(*) FROM BATCH_TEST_RECORDS WHERE BATCH_TEST_RECORDS.test_id = BATCH_TESTS.id AND BATCH_TEST_RECORDS.attendance_status = 'ABSENT') AS absent_count,
                (SELECT COUNT(*) FROM BATCH_TEST_RECORDS WHERE BATCH_TEST_RECORDS.test_id = BATCH_TESTS.id AND BATCH_TEST_RECORDS.marks_obtained IS NOT NULL) AS marks_entered_count
         FROM BATCH_TESTS
         LEFT JOIN SUBJECTS ON SUBJECTS.id = BATCH_TESTS.subject_id
         LEFT JOIN USERS CREATOR ON CREATOR.id = BATCH_TESTS.created_by
         WHERE BATCH_TESTS.batch_id = ?
         ORDER BY BATCH_TESTS.test_date DESC, BATCH_TESTS.id DESC`,
        [batch_id],
    ).catch((error) => {
        logger.error(`getBatchTestsByBatchId: ${error}`);
        return [];
    });
}

function getBatchTestById({ id }) {
    return executeSQLQueryParameterized(
        `SELECT BATCH_TESTS.*,
                SUBJECTS.title AS subject_title,
                CREATOR.full_name AS created_by_full_name,
                (SELECT COURSE_SUBJECTS.course_id
                 FROM COURSE_SUBJECTS
                 WHERE COURSE_SUBJECTS.subject_id = BATCH_TESTS.subject_id
                 ORDER BY COURSE_SUBJECTS.id ASC
                 LIMIT 1) AS course_id,
                (SELECT COUNT(*) FROM BATCH_USERS WHERE BATCH_USERS.batch_id = BATCH_TESTS.batch_id) AS student_count,
                (SELECT COUNT(*) FROM BATCH_TEST_RECORDS WHERE BATCH_TEST_RECORDS.test_id = BATCH_TESTS.id AND BATCH_TEST_RECORDS.attendance_status = 'PRESENT') AS present_count,
                (SELECT COUNT(*) FROM BATCH_TEST_RECORDS WHERE BATCH_TEST_RECORDS.test_id = BATCH_TESTS.id AND BATCH_TEST_RECORDS.attendance_status = 'ABSENT') AS absent_count,
                (SELECT COUNT(*) FROM BATCH_TEST_RECORDS WHERE BATCH_TEST_RECORDS.test_id = BATCH_TESTS.id AND BATCH_TEST_RECORDS.marks_obtained IS NOT NULL) AS marks_entered_count
         FROM BATCH_TESTS
         LEFT JOIN SUBJECTS ON SUBJECTS.id = BATCH_TESTS.subject_id
         LEFT JOIN USERS CREATOR ON CREATOR.id = BATCH_TESTS.created_by
         WHERE BATCH_TESTS.id = ?`,
        [id],
    )
        .then((result) => (result.length > 0 ? result[0] : false))
        .catch((error) => {
            logger.error(`getBatchTestById: ${error}`);
            return false;
        });
}

function addBatchTest({
    batch_id,
    subject_id,
    test_date,
    total_marks,
    passing_marks,
    start_time = null,
    end_time = null,
    comment = null,
    paper_style_url = null,
    paper_style_description = null,
    imp_topics_url = null,
    created_by = null,
}) {
    return executeSQLQueryParameterized(
        `INSERT INTO BATCH_TESTS (batch_id, subject_id, test_date, total_marks, passing_marks, start_time, end_time, comment, paper_style_url, paper_style_description, imp_topics_url, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
            batch_id,
            subject_id,
            test_date,
            total_marks,
            passing_marks,
            start_time,
            end_time,
            comment,
            paper_style_url,
            paper_style_description,
            imp_topics_url,
            created_by,
        ],
    )
        .then((result) => result.insertId)
        .catch((error) => logger.error(`addBatchTest: ${error}`));
}

function updateBatchTestById({
    id,
    subject_id,
    test_date,
    total_marks,
    passing_marks,
    start_time = null,
    end_time = null,
    comment = null,
    paper_style_url = null,
    paper_style_description = null,
    imp_topics_url = null,
}) {
    return executeSQLQueryParameterized(
        "UPDATE BATCH_TESTS SET subject_id=?, test_date=?, total_marks=?, passing_marks=?, start_time=?, end_time=?, comment=?, paper_style_url=?, paper_style_description=?, imp_topics_url=? WHERE id=?",
        [subject_id, test_date, total_marks, passing_marks, start_time, end_time, comment, paper_style_url, paper_style_description, imp_topics_url, id],
    ).catch((error) => logger.error(`updateBatchTestById: ${error}`));
}

function deleteBatchTestById({ id }) {
    return executeSQLQueryParameterized(`DELETE FROM BATCH_TEST_PAPERS WHERE test_id=?`, [id])
        .then(() => executeSQLQueryParameterized(`DELETE FROM BATCH_TEST_RECORDS WHERE test_id=?`, [id]))
        .then(() => executeSQLQueryParameterized(`DELETE FROM BATCH_TEST_SUPERVISORS WHERE test_id=?`, [id]))
        .then(() => executeSQLQueryParameterized(`DELETE FROM BATCH_TESTS WHERE id=?`, [id]))
        .catch((error) => logger.error(`deleteBatchTestById: ${error}`));
}

function getBatchTestSupervisors({ test_id }) {
    return executeSQLQueryParameterized(
        `SELECT BATCH_TEST_SUPERVISORS.id, BATCH_TEST_SUPERVISORS.test_id, BATCH_TEST_SUPERVISORS.user_id,
                BATCH_TEST_SUPERVISORS.created_on, USERS.full_name, USERS.email, USERS.phone
         FROM BATCH_TEST_SUPERVISORS
         INNER JOIN USERS ON USERS.id = BATCH_TEST_SUPERVISORS.user_id
         WHERE BATCH_TEST_SUPERVISORS.test_id = ?
         ORDER BY USERS.full_name ASC`,
        [test_id],
    ).catch((error) => {
        logger.error(`getBatchTestSupervisors: ${error}`);
        return [];
    });
}

function deleteBatchTestSupervisorsByTestId({ test_id }) {
    return executeSQLQueryParameterized(`DELETE FROM BATCH_TEST_SUPERVISORS WHERE test_id=?`, [test_id]).catch((error) =>
        logger.error(`deleteBatchTestSupervisorsByTestId: ${error}`),
    );
}

function addBatchTestSupervisor({ test_id, user_id, created_by = null }) {
    return executeSQLQueryParameterized(`INSERT INTO BATCH_TEST_SUPERVISORS (test_id, user_id, created_by) VALUES (?,?,?)`, [
        test_id,
        user_id,
        created_by,
    ])
        .then((result) => result.insertId)
        .catch((error) => logger.error(`addBatchTestSupervisor: ${error}`));
}

async function setBatchTestSupervisors({ test_id, user_ids = [], created_by = null }) {
    await deleteBatchTestSupervisorsByTestId({ test_id });
    const uniqueIds = [...new Set((user_ids || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
    for (const user_id of uniqueIds) {
        await addBatchTestSupervisor({ test_id, user_id, created_by });
    }
    return getBatchTestSupervisors({ test_id });
}

function isBatchTestSupervisor({ test_id, user_id }) {
    return executeSQLQueryParameterized(`SELECT id FROM BATCH_TEST_SUPERVISORS WHERE test_id = ? AND user_id = ? LIMIT 1`, [test_id, user_id])
        .then((result) => result.length > 0)
        .catch((error) => {
            logger.error(`isBatchTestSupervisor: ${error}`);
            return false;
        });
}

function isUserSupervisorOfAnyBatchTest({ batch_id, user_id }) {
    return executeSQLQueryParameterized(
        `SELECT BATCH_TEST_SUPERVISORS.id
         FROM BATCH_TEST_SUPERVISORS
         INNER JOIN BATCH_TESTS ON BATCH_TESTS.id = BATCH_TEST_SUPERVISORS.test_id
         WHERE BATCH_TESTS.batch_id = ? AND BATCH_TEST_SUPERVISORS.user_id = ?
         LIMIT 1`,
        [batch_id, user_id],
    )
        .then((result) => result.length > 0)
        .catch((error) => {
            logger.error(`isUserSupervisorOfAnyBatchTest: ${error}`);
            return false;
        });
}

function getSupervisedTestIdsByBatchAndUser({ batch_id, user_id }) {
    return executeSQLQueryParameterized(
        `SELECT BATCH_TEST_SUPERVISORS.test_id
         FROM BATCH_TEST_SUPERVISORS
         INNER JOIN BATCH_TESTS ON BATCH_TESTS.id = BATCH_TEST_SUPERVISORS.test_id
         WHERE BATCH_TESTS.batch_id = ? AND BATCH_TEST_SUPERVISORS.user_id = ?`,
        [batch_id, user_id],
    )
        .then((rows) => rows.map((row) => Number(row.test_id)))
        .catch((error) => {
            logger.error(`getSupervisedTestIdsByBatchAndUser: ${error}`);
            return [];
        });
}

function getTestResultStatuses() {
    return executeSQLQueryParameterized("SELECT id, title, color FROM TEST_RESULT_STATUSES ORDER BY id ASC").catch((error) => {
        logger.error(`getTestResultStatuses: ${error}`);
        return [];
    });
}

let testResultStatusIdCache = null;

async function getTestResultStatusIdByTitle(title) {
    if (!testResultStatusIdCache) {
        const rows = await getTestResultStatuses();
        testResultStatusIdCache = {};
        for (const row of rows || []) {
            testResultStatusIdCache[String(row.title).toLowerCase()] = Number(row.id);
        }
    }
    return testResultStatusIdCache[String(title || "").toLowerCase()] || null;
}

async function resolveResultStatusId({ attendance_status, marks_obtained, passing_marks, is_left = false }) {
    if (is_left || String(attendance_status || "").toUpperCase() === "ABSENT") {
        return getTestResultStatusIdByTitle("Absent");
    }
    if (marks_obtained === null || marks_obtained === undefined || marks_obtained === "") {
        return getTestResultStatusIdByTitle("Pending");
    }
    const marks = Number(marks_obtained);
    const passing = passing_marks != null && passing_marks !== "" ? Number(passing_marks) : null;
    if (!Number.isFinite(marks) || !Number.isFinite(passing)) {
        return getTestResultStatusIdByTitle("Pending");
    }
    return marks >= passing ? getTestResultStatusIdByTitle("Pass") : getTestResultStatusIdByTitle("Fail");
}

function getBatchTestRecords({ test_id, batch_id }) {
    return executeSQLQueryParameterized(
        `SELECT BATCH_USERS.user_id, BATCH_USERS.roll_no, BATCH_USERS.is_left, BATCH_USERS.left_on,
                USERS.full_name, USERS.email, USERS.phone, USERS.active,
                BATCH_TEST_RECORDS.id AS record_id,
                COALESCE(BATCH_TEST_RECORDS.attendance_status, 'ABSENT') AS attendance_status,
                BATCH_TEST_RECORDS.marks_obtained,
                BATCH_TEST_RECORDS.result_status_id,
                TEST_RESULT_STATUSES.title AS result_status_title,
                TEST_RESULT_STATUSES.color AS result_status_color,
                BATCH_TEST_RECORDS.comment
         FROM BATCH_USERS
         INNER JOIN USERS ON USERS.id = BATCH_USERS.user_id
         LEFT JOIN BATCH_TEST_RECORDS
            ON BATCH_TEST_RECORDS.test_id = ? AND BATCH_TEST_RECORDS.user_id = BATCH_USERS.user_id
         LEFT JOIN TEST_RESULT_STATUSES ON TEST_RESULT_STATUSES.id = BATCH_TEST_RECORDS.result_status_id
         WHERE BATCH_USERS.batch_id = ?
         ORDER BY BATCH_USERS.roll_no ASC, BATCH_USERS.id ASC`,
        [test_id, batch_id],
    )
        .then((rows) => (rows || []).map((row) => ({ ...row, is_left: !!row.is_left })))
        .catch((error) => {
            logger.error(`getBatchTestRecords: ${error}`);
            return [];
        });
}

function deleteBatchTestRecordsByTestId({ test_id }) {
    return executeSQLQueryParameterized(`DELETE FROM BATCH_TEST_RECORDS WHERE test_id=?`, [test_id]).catch((error) =>
        logger.error(`deleteBatchTestRecordsByTestId: ${error}`),
    );
}

function addBatchTestRecord({
    test_id,
    user_id,
    attendance_status,
    marks_obtained = null,
    result_status_id = null,
    comment = null,
    created_by = null,
}) {
    return executeSQLQueryParameterized(
        `INSERT INTO BATCH_TEST_RECORDS (test_id, user_id, attendance_status, marks_obtained, result_status_id, comment, created_by) VALUES (?,?,?,?,?,?,?)`,
        [test_id, user_id, attendance_status, marks_obtained, result_status_id, comment, created_by],
    )
        .then((result) => result.insertId)
        .catch((error) => logger.error(`addBatchTestRecord: ${error}`));
}

async function setBatchTestRecords({ test_id, records = [], created_by = null }) {
    await deleteBatchTestRecordsByTestId({ test_id });
    for (const record of records) {
        await addBatchTestRecord({
            test_id,
            user_id: record.user_id,
            attendance_status: record.attendance_status,
            marks_obtained: record.marks_obtained,
            result_status_id: record.result_status_id,
            comment: record.comment,
            created_by,
        });
    }
}

async function recalculateBatchTestResultStatuses({ test_id, passing_marks }) {
    const rows = await executeSQLQueryParameterized(`SELECT id, attendance_status, marks_obtained FROM BATCH_TEST_RECORDS WHERE test_id = ?`, [
        test_id,
    ]).catch((error) => {
        logger.error(`recalculateBatchTestResultStatuses select: ${error}`);
        return [];
    });

    for (const row of rows || []) {
        const result_status_id = await resolveResultStatusId({
            attendance_status: row.attendance_status,
            marks_obtained: row.marks_obtained,
            passing_marks,
        });
        await executeSQLQueryParameterized(`UPDATE BATCH_TEST_RECORDS SET result_status_id=? WHERE id=?`, [result_status_id, row.id]).catch((error) =>
            logger.error(`recalculateBatchTestResultStatuses update: ${error}`),
        );
    }
}

function getBatchTestPapers({ test_id }) {
    return executeSQLQueryParameterized(
        `SELECT BATCH_TEST_PAPERS.*, USERS.full_name AS created_by_full_name
         FROM BATCH_TEST_PAPERS
         LEFT JOIN USERS ON USERS.id = BATCH_TEST_PAPERS.created_by
         WHERE BATCH_TEST_PAPERS.test_id = ?
         ORDER BY FIELD(BATCH_TEST_PAPERS.paper_type, 'PAPER', 'SOLUTION', 'TOPPERS')`,
        [test_id],
    ).catch((error) => {
        logger.error(`getBatchTestPapers: ${error}`);
        return [];
    });
}

function upsertBatchTestPaper({ test_id, paper_type, file_path, created_by = null }) {
    return executeSQLQueryParameterized(
        `INSERT INTO BATCH_TEST_PAPERS (test_id, paper_type, file_path, created_by) VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE file_path=VALUES(file_path), created_by=VALUES(created_by)`,
        [test_id, paper_type, file_path, created_by],
    ).catch((error) => logger.error(`upsertBatchTestPaper: ${error}`));
}

function deleteBatchTestPaper({ test_id, paper_type }) {
    return executeSQLQueryParameterized(`DELETE FROM BATCH_TEST_PAPERS WHERE test_id=? AND paper_type=?`, [test_id, paper_type]).catch((error) =>
        logger.error(`deleteBatchTestPaper: ${error}`),
    );
}

function getBatchTestSupplementsByTestId({ test_id }) {
    return executeSQLQueryParameterized(
        `SELECT BATCH_TEST_STUDENT_SUPPLEMENTS.*, USERS.full_name AS uploaded_by_full_name
         FROM BATCH_TEST_STUDENT_SUPPLEMENTS
         LEFT JOIN USERS ON USERS.id = BATCH_TEST_STUDENT_SUPPLEMENTS.uploaded_by
         WHERE BATCH_TEST_STUDENT_SUPPLEMENTS.test_id = ?`,
        [test_id],
    ).catch((error) => {
        logger.error(`getBatchTestSupplementsByTestId: ${error}`);
        return [];
    });
}

function getBatchTestStudentSupplement({ test_id, user_id }) {
    return executeSQLQueryParameterized(
        `SELECT * FROM BATCH_TEST_STUDENT_SUPPLEMENTS WHERE test_id = ? AND user_id = ?`,
        [test_id, user_id],
    )
        .then((rows) => (rows.length ? rows[0] : false))
        .catch((error) => {
            logger.error(`getBatchTestStudentSupplement: ${error}`);
            return false;
        });
}

function addBatchTestStudentSupplement({ test_id, user_id, file_url, uploaded_by = null }) {
    return executeSQLQueryParameterized(
        `INSERT INTO BATCH_TEST_STUDENT_SUPPLEMENTS (test_id, user_id, file_url, uploaded_by) VALUES (?,?,?,?)`,
        [test_id, user_id, file_url, uploaded_by],
    )
        .then((result) => result.insertId)
        .catch((error) => {
            logger.error(`addBatchTestStudentSupplement: ${error}`);
            return false;
        });
}

function upsertBatchTestStudentSupplement({ test_id, user_id, file_url, uploaded_by = null }) {
    return executeSQLQueryParameterized(
        `INSERT INTO BATCH_TEST_STUDENT_SUPPLEMENTS (test_id, user_id, file_url, uploaded_by) VALUES (?,?,?,?)
         ON DUPLICATE KEY UPDATE file_url=VALUES(file_url), uploaded_by=VALUES(uploaded_by)`,
        [test_id, user_id, file_url, uploaded_by],
    ).catch((error) => {
        logger.error(`upsertBatchTestStudentSupplement: ${error}`);
        return false;
    });
}

function deleteBatchTestStudentSupplement({ test_id, user_id }) {
    return executeSQLQueryParameterized(`DELETE FROM BATCH_TEST_STUDENT_SUPPLEMENTS WHERE test_id=? AND user_id=?`, [test_id, user_id]).catch(
        (error) => {
            logger.error(`deleteBatchTestStudentSupplement: ${error}`);
            return false;
        },
    );
}

function getStudentBatchTestsByUserId({ user_id }) {
    return executeSQLQueryParameterized(
        `SELECT BATCH_TESTS.*,
                SUBJECTS.title AS subject_title,
                BATCHES.title AS batch_title,
                BATCHES.id AS batch_id,
                BATCH_USERS.roll_no,
                BATCH_USERS.is_left,
                BATCH_TEST_RECORDS.attendance_status,
                BATCH_TEST_RECORDS.marks_obtained,
                BATCH_TEST_RECORDS.result_status_id,
                BATCH_TEST_RECORDS.comment AS record_comment,
                TEST_RESULT_STATUSES.title AS result_status_title,
                TEST_RESULT_STATUSES.color AS result_status_color,
                SUPPLEMENT.file_url AS supplement_file_url,
                SUPPLEMENT.uploaded_on AS supplement_uploaded_on,
                (SELECT COUNT(*) FROM BATCH_TEST_PAPERS P WHERE P.test_id = BATCH_TESTS.id AND P.paper_type = 'PAPER') AS has_paper,
                (SELECT COUNT(*) FROM BATCH_TEST_PAPERS P WHERE P.test_id = BATCH_TESTS.id AND P.paper_type = 'SOLUTION') AS has_solution,
                (SELECT COUNT(*) FROM BATCH_TEST_PAPERS P WHERE P.test_id = BATCH_TESTS.id AND P.paper_type = 'TOPPERS') AS has_toppers
         FROM BATCH_USERS
         INNER JOIN BATCH_TESTS ON BATCH_TESTS.batch_id = BATCH_USERS.batch_id
         INNER JOIN BATCHES ON BATCHES.id = BATCH_USERS.batch_id
         LEFT JOIN SUBJECTS ON SUBJECTS.id = BATCH_TESTS.subject_id
         LEFT JOIN BATCH_TEST_RECORDS
            ON BATCH_TEST_RECORDS.test_id = BATCH_TESTS.id AND BATCH_TEST_RECORDS.user_id = BATCH_USERS.user_id
         LEFT JOIN TEST_RESULT_STATUSES ON TEST_RESULT_STATUSES.id = BATCH_TEST_RECORDS.result_status_id
         LEFT JOIN BATCH_TEST_STUDENT_SUPPLEMENTS SUPPLEMENT
            ON SUPPLEMENT.test_id = BATCH_TESTS.id AND SUPPLEMENT.user_id = BATCH_USERS.user_id
         WHERE BATCH_USERS.user_id = ?
           AND BATCH_USERS.is_left = FALSE
         ORDER BY BATCH_TESTS.test_date DESC, BATCH_TESTS.id DESC`,
        [user_id],
    )
        .then((rows) => (rows || []).map((row) => ({ ...row, is_left: !!row.is_left })))
        .catch((error) => {
            logger.error(`getStudentBatchTestsByUserId: ${error}`);
            return [];
        });
}

function getStudentBatchTestById({ test_id, user_id }) {
    return executeSQLQueryParameterized(
        `SELECT BATCH_TESTS.*,
                SUBJECTS.title AS subject_title,
                BATCHES.title AS batch_title,
                BATCHES.id AS batch_id,
                BATCH_USERS.roll_no,
                BATCH_USERS.is_left,
                BATCH_TEST_RECORDS.attendance_status,
                BATCH_TEST_RECORDS.marks_obtained,
                BATCH_TEST_RECORDS.result_status_id,
                BATCH_TEST_RECORDS.comment AS record_comment,
                TEST_RESULT_STATUSES.title AS result_status_title,
                TEST_RESULT_STATUSES.color AS result_status_color,
                SUPPLEMENT.id AS supplement_id,
                SUPPLEMENT.file_url AS supplement_file_url,
                SUPPLEMENT.uploaded_on AS supplement_uploaded_on
         FROM BATCH_USERS
         INNER JOIN BATCH_TESTS ON BATCH_TESTS.batch_id = BATCH_USERS.batch_id AND BATCH_TESTS.id = ?
         INNER JOIN BATCHES ON BATCHES.id = BATCH_USERS.batch_id
         LEFT JOIN SUBJECTS ON SUBJECTS.id = BATCH_TESTS.subject_id
         LEFT JOIN BATCH_TEST_RECORDS
            ON BATCH_TEST_RECORDS.test_id = BATCH_TESTS.id AND BATCH_TEST_RECORDS.user_id = BATCH_USERS.user_id
         LEFT JOIN TEST_RESULT_STATUSES ON TEST_RESULT_STATUSES.id = BATCH_TEST_RECORDS.result_status_id
         LEFT JOIN BATCH_TEST_STUDENT_SUPPLEMENTS SUPPLEMENT
            ON SUPPLEMENT.test_id = BATCH_TESTS.id AND SUPPLEMENT.user_id = BATCH_USERS.user_id
         WHERE BATCH_USERS.user_id = ?
           AND BATCH_USERS.is_left = FALSE
         LIMIT 1`,
        [test_id, user_id],
    )
        .then((rows) => (rows.length ? { ...rows[0], is_left: !!rows[0].is_left } : false))
        .catch((error) => {
            logger.error(`getStudentBatchTestById: ${error}`);
            return false;
        });
}

async function getBatchTestDetail({ id }) {
    const test = await getBatchTestById({ id });
    if (!test) {
        return false;
    }

    const [supervisors, records, papers, supplements] = await Promise.all([
        getBatchTestSupervisors({ test_id: id }),
        getBatchTestRecords({ test_id: id, batch_id: test.batch_id }),
        getBatchTestPapers({ test_id: id }),
        getBatchTestSupplementsByTestId({ test_id: id }),
    ]);

    const supplementByUser = new Map((supplements || []).map((row) => [Number(row.user_id), row]));
    const recordsWithSupplements = (records || []).map((row) => {
        const supplement = supplementByUser.get(Number(row.user_id));
        return {
            ...row,
            supplement_file_url: supplement?.file_url || null,
            supplement_uploaded_on: supplement?.uploaded_on || null,
            supplement_id: supplement?.id || null,
        };
    });

    return { ...test, supervisors, records: recordsWithSupplements, papers };
}

function getBatchTestSubjectsByCourseId({ course_id }) {
    return executeSQLQueryParameterized(
        `SELECT SUBJECTS.*
         FROM SUBJECTS
         INNER JOIN COURSE_SUBJECTS ON COURSE_SUBJECTS.subject_id = SUBJECTS.id
         WHERE COURSE_SUBJECTS.course_id = ?
            OR COURSE_SUBJECTS.course_id IN (
                SELECT BUNDLED_COURSES.bundled_course_id FROM BUNDLED_COURSES WHERE BUNDLED_COURSES.course_id = ?
            )
         GROUP BY SUBJECTS.id
         ORDER BY MIN(COURSE_SUBJECTS.view_index) ASC, SUBJECTS.title ASC`,
        [course_id, course_id],
    ).catch((error) => {
        logger.error(`getBatchTestSubjectsByCourseId: ${error}`);
        return [];
    });
}

module.exports = {
    getBatchTestsByBatchId,
    getBatchTestById,
    addBatchTest,
    updateBatchTestById,
    deleteBatchTestById,
    getBatchTestSupervisors,
    setBatchTestSupervisors,
    isBatchTestSupervisor,
    isUserSupervisorOfAnyBatchTest,
    getSupervisedTestIdsByBatchAndUser,
    getBatchTestRecords,
    setBatchTestRecords,
    getTestResultStatuses,
    resolveResultStatusId,
    recalculateBatchTestResultStatuses,
    getBatchTestPapers,
    upsertBatchTestPaper,
    deleteBatchTestPaper,
    getBatchTestDetail,
    getBatchTestSubjectsByCourseId,
    getBatchTestSupplementsByTestId,
    getBatchTestStudentSupplement,
    addBatchTestStudentSupplement,
    upsertBatchTestStudentSupplement,
    deleteBatchTestStudentSupplement,
    getStudentBatchTestsByUserId,
    getStudentBatchTestById,
};

const { executeSQLQueryParameterized } = require("../libs/db");
const { logger } = require("sahas_utils");

function addSelfTestAttempt({
    user_id,
    subject_id,
    subject_title = null,
    chapter_ids = null,
    chapter_titles = null,
    total_questions = 0,
    correct_answers = 0,
    incorrect_answers = 0,
    skipped = 0,
    score_percent = 0,
}) {
    return executeSQLQueryParameterized(
        `INSERT INTO SELF_TEST_ATTEMPTS
            (user_id, subject_id, subject_title, chapter_ids, chapter_titles, total_questions, correct_answers, incorrect_answers, skipped, score_percent)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [
            user_id,
            subject_id,
            subject_title,
            chapter_ids,
            chapter_titles,
            total_questions,
            correct_answers,
            incorrect_answers,
            skipped,
            score_percent,
        ],
    )
        .then((result) => result.insertId)
        .catch((error) => {
            logger.error(`addSelfTestAttempt: ${error}`);
            return false;
        });
}

function getSelfTestAttemptsByUserId({ user_id, subject_id = null }) {
    const params = [user_id];
    let subjectClause = "";
    if (subject_id != null && subject_id !== "") {
        subjectClause = " AND subject_id = ?";
        params.push(Number(subject_id));
    }
    return executeSQLQueryParameterized(
        `SELECT SELF_TEST_ATTEMPTS.*
         FROM SELF_TEST_ATTEMPTS
         WHERE user_id = ?${subjectClause}
         ORDER BY created_on DESC, id DESC`,
        params,
    ).catch((error) => {
        logger.error(`getSelfTestAttemptsByUserId: ${error}`);
        return [];
    });
}

function getSelfTestAttemptById({ id, user_id }) {
    return executeSQLQueryParameterized(
        `SELECT SELF_TEST_ATTEMPTS.*
         FROM SELF_TEST_ATTEMPTS
         WHERE id = ? AND user_id = ?`,
        [id, user_id],
    )
        .then((rows) => (rows.length ? rows[0] : false))
        .catch((error) => {
            logger.error(`getSelfTestAttemptById: ${error}`);
            return false;
        });
}

module.exports = {
    addSelfTestAttempt,
    getSelfTestAttemptsByUserId,
    getSelfTestAttemptById,
};

const { executeSQLQueryParameterized } = require("../libs/db");
const { logger } = require("sahas_utils");

//freeze
function addSubject({ title, background_color = null, test_timer_minutes = null, test_size = null, active = true }) {
    return executeSQLQueryParameterized(`INSERT INTO SUBJECTS(title,background_color,test_timer_minutes,test_size,active) VALUES(?,?,?,?,?)`, [
        title,
        background_color,
        test_timer_minutes,
        test_size,
        active,
    ])
        .then((result) => result.insertId)
        .catch((error) => logger.error(`addSubject: ${error}`));
}

//freeze
function updateSubjectById({ id, title, background_color = null, test_timer_minutes = null, test_size = null, active = true }) {
    return executeSQLQueryParameterized(`UPDATE SUBJECTS SET title=?,background_color=?,test_timer_minutes=?,test_size=?,active=? WHERE id=?`, [
        title,
        background_color,
        test_timer_minutes,
        test_size,
        active,
        id,
    ]).catch((error) => logger.error(`updateSubjectById: ${error}`));
}

//freeze
function getAllSubjects({ include_inactive = true } = {}) {
    const activeClause = include_inactive ? "" : " WHERE active = TRUE";
    return executeSQLQueryParameterized(`SELECT * FROM SUBJECTS${activeClause}`).catch((error) => logger.error(`getAllSubjects: ${error}`));
}

//freeze
function getSubjectById({ id }) {
    return executeSQLQueryParameterized(`SELECT * FROM SUBJECTS WHERE id=?`, [id])
        .then((result) => (result.length > 0 ? result[0] : false))
        .catch((error) => logger.error(`getSubjectById: ${error}`));
}

module.exports = { addSubject, updateSubjectById, getAllSubjects, getSubjectById };

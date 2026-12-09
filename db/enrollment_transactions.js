const { executeSQLQueryParameterized } = require("../libs/db");
const { logger } = require("sahas_utils");

//freeze
function getTransactionsByEnrollmentId({ enrollment_id }) {
    return executeSQLQueryParameterized(
        `SELECT ENROLLMENT_TRANSACTIONS.*,USERS.full_name AS created_by_full_name FROM ENROLLMENT_TRANSACTIONS LEFT JOIN USERS ON ENROLLMENT_TRANSACTIONS.created_by=USERS.id WHERE enrollment_id=?`,
        [enrollment_id],
    ).catch((error) => {
        logger.error(`getTransactionsByEnrollmentId: ${error}`);
        return [];
    });
}

//freeze
function addEnrollmentTransaction({
    enrollment_id,
    amount,
    cgst,
    sgst,
    created_by,
    coupon_code = null,
    discount = 0,
    note,
    type,
    image = null,
    gateway_txn_id = null,
}) {
    return executeSQLQueryParameterized(
        `INSERT INTO ENROLLMENT_TRANSACTIONS(enrollment_id,amount,cgst,sgst,created_by,coupon_code,discount,note,type,image,gateway_txn_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        [enrollment_id, amount, cgst, sgst, created_by, coupon_code, discount, note, type, image, gateway_txn_id],
    )
        .then((result) => result.insertId)
        .catch((error) => logger.error(`addEnrollmentTransaction: ${error}`));
}

function getEnrollmentTransactionByGatewayTxnId({ gateway_txn_id }) {
    return executeSQLQueryParameterized(`SELECT * FROM ENROLLMENT_TRANSACTIONS WHERE gateway_txn_id=? LIMIT 1`, [gateway_txn_id])
        .then((rows) => (rows?.length ? rows[0] : null))
        .catch((error) => {
            logger.error(`getEnrollmentTransactionByGatewayTxnId: ${error}`);
            return null;
        });
}

//freeze
function updateEnrollmentTransactionInvoiceById({ id, invoice }) {
    return executeSQLQueryParameterized(`UPDATE ENROLLMENT_TRANSACTIONS SET invoice=? where id=?`, [invoice, id]).catch((error) =>
        logger.error(`updateEnrollmentTransactionInvoiceById: ${error}`),
    );
}

//freeze
function getEnrollmentTransactionById({ id }) {
    return executeSQLQueryParameterized(
        "SELECT ENROLLMENT_TRANSACTIONS.*,USERS.full_name AS created_by_full_name FROM ENROLLMENT_TRANSACTIONS LEFT JOIN USERS ON ENROLLMENT_TRANSACTIONS.created_by = USERS.id WHERE ENROLLMENT_TRANSACTIONS.id=? ",
        [id],
    )
        .then((result) => (result.length > 0 ? result[0] : false))
        .catch((error) => logger.error(`getEnrollmentTransactionById: ${error}`));
}

//freeze
function getEnrollmentTransactionsForInterval({ start_date, end_date, type, order_by = "DESC" }) {
    const params = [start_date, end_date];
    let typeClause = "ENROLLMENT_TRANSACTIONS.type NOT IN ('SCH','DIS')";

    if (type) {
        typeClause = "ENROLLMENT_TRANSACTIONS.type = ?";
        params.unshift(type);
    }

    return executeSQLQueryParameterized(
        `SELECT 
            ENROLLMENT_TRANSACTIONS.id,
            ENROLLMENT_TRANSACTIONS.enrollment_id,
            ENROLLMENTS.user_id,
            ENROLLMENTS.handler, 
            ENROLLMENT_TRANSACTIONS.original,
            ENROLLMENT_TRANSACTIONS.cgst,
            ENROLLMENT_TRANSACTIONS.sgst,
            ENROLLMENT_TRANSACTIONS.amount,
            ENROLLMENT_TRANSACTIONS.type,
            ENROLLMENT_TRANSACTIONS.invoice, 
            ENROLLMENT_TRANSACTIONS.manually_verified, 
            ENROLLMENT_TRANSACTIONS.created_on, 
            USERS.full_name,
            CREATORS.id as created_by_id,
            CREATORS.full_name as created_by_full_name
        FROM ENROLLMENT_TRANSACTIONS 
        LEFT JOIN ENROLLMENTS 
            ON ENROLLMENT_TRANSACTIONS.enrollment_id = ENROLLMENTS.id 
        LEFT JOIN USERS 
            ON ENROLLMENTS.user_id = USERS.id 
        LEFT JOIN USERS AS CREATORS 
            ON ENROLLMENTS.created_by = CREATORS.id 
        WHERE ${typeClause} AND ENROLLMENT_TRANSACTIONS.created_on BETWEEN ? AND ? 
        ORDER BY ENROLLMENT_TRANSACTIONS.created_on ${order_by}`,
        params,
    ).catch((error) => logger.error(`getEnrollmentTransactionsForInterval: ${error}`));
}

//freeze
function getEnrollmentTransactionsForReport({ start_date, end_date, type, order_by = "DESC" }) {
    const params = [start_date, end_date];
    let typeClause = "ENROLLMENT_TRANSACTIONS.type NOT IN ('SCH','DIS')";

    if (type) {
        typeClause = "ENROLLMENT_TRANSACTIONS.type = ?";
        params.unshift(type);
    }

    return executeSQLQueryParameterized(
        `SELECT 
            ENROLLMENTS.user_id AS user_id,
            USERS.full_name AS full_name,
            USERS.phone AS phone,
            USERS.email AS email,
            (
                SELECT GROUP_CONCAT(COURSES.title ORDER BY ENROLLMENT_COURSES.id SEPARATOR '-')
                FROM ENROLLMENT_COURSES
                LEFT JOIN COURSES ON COURSES.id = ENROLLMENT_COURSES.course_id
                WHERE ENROLLMENT_COURSES.enrollment_id = ENROLLMENTS.id
            ) AS courses,
            ENROLLMENTS.handler AS handler,
            ENROLLMENT_TRANSACTIONS.id AS transaction_id,
            ENROLLMENT_TRANSACTIONS.created_on AS transaction_date,
            ENROLLMENT_TRANSACTIONS.original AS original,
            ENROLLMENT_TRANSACTIONS.cgst AS cgst,
            ENROLLMENT_TRANSACTIONS.sgst AS sgst,
            ENROLLMENT_TRANSACTIONS.amount AS amount,
            ENROLLMENT_TRANSACTIONS.invoice AS invoice
        FROM ENROLLMENT_TRANSACTIONS 
        LEFT JOIN ENROLLMENTS 
            ON ENROLLMENT_TRANSACTIONS.enrollment_id = ENROLLMENTS.id 
        LEFT JOIN USERS 
            ON ENROLLMENTS.user_id = USERS.id 
        WHERE ${typeClause} AND ENROLLMENT_TRANSACTIONS.created_on BETWEEN ? AND ? 
        ORDER BY ENROLLMENT_TRANSACTIONS.created_on ${order_by}`,
        params,
    ).catch((error) => logger.error(`getEnrollmentTransactionsForReport: ${error}`));
}

//freeze
function updateEnrollmentTransactionVerificationById({ manually_verified, id }) {
    return executeSQLQueryParameterized(`UPDATE ENROLLMENT_TRANSACTIONS SET manually_verified=? WHERE id=?`, [manually_verified, id]).catch((error) =>
        logger.error(`updateEnrollmentTransactionVerificationById: ${error}`),
    );
}

module.exports = {
    addEnrollmentTransaction,
    getEnrollmentTransactionByGatewayTxnId,
    getTransactionsByEnrollmentId,
    getEnrollmentTransactionById,
    updateEnrollmentTransactionInvoiceById,
    getEnrollmentTransactionsForInterval,
    getEnrollmentTransactionsForReport,
    updateEnrollmentTransactionVerificationById,
};

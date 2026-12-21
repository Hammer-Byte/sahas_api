const { executeSQLQueryParameterized } = require("../libs/db");
const { logger } = require("sahas_utils");
const { formatAppDateTime, normalizeIndianPhone } = require("../utils");

function buildContactSearch(search) {
    if (!search) {
        return { sql: "", params: [] };
    }
    const raw = String(search).trim();
    const { phone } = normalizeIndianPhone(raw);
    const like = `%${raw}%`;
    if (phone) {
        return {
            sql: " AND (c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR c.phone = ? OR c.notes LIKE ?)",
            params: [like, like, like, phone, like],
        };
    }
    return {
        sql: " AND (c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR c.notes LIKE ?)",
        params: [like, like, like, like],
    };
}

function getWaContactsByGroupId({ group_id, search = null, limit = 50, offSet = 0 }) {
    const searchPart = buildContactSearch(search);
    const params = [group_id, ...searchPart.params, Number(limit) || 50, Number(offSet) || 0];
    return executeSQLQueryParameterized(
        `SELECT c.* FROM WA_CONTACTS c
         WHERE c.group_id = ? AND c.active = 1 ${searchPart.sql}
         ORDER BY c.id DESC
         LIMIT ? OFFSET ?`,
        params,
    ).catch((error) => {
        logger.error(`getWaContactsByGroupId: ${error}`);
        return [];
    });
}

function countWaContactsByGroupId({ group_id, search = null }) {
    const searchPart = buildContactSearch(search);
    const aliasSql = searchPart.sql.replace(/c\./g, "");
    return executeSQLQueryParameterized(
        `SELECT COUNT(*) AS cnt FROM WA_CONTACTS WHERE group_id = ? AND active = 1 ${aliasSql}`,
        [group_id, ...searchPart.params],
    )
        .then((rows) => Number(rows?.[0]?.cnt || 0))
        .catch((error) => {
            logger.error(`countWaContactsByGroupId: ${error}`);
            return 0;
        });
}

function getWaContactById({ id }) {
    return executeSQLQueryParameterized(`SELECT * FROM WA_CONTACTS WHERE id = ?`, [id])
        .then((result) => (result.length > 0 ? result[0] : false))
        .catch((error) => {
            logger.error(`getWaContactById: ${error}`);
            return false;
        });
}

function getWaContactByGroupAndPhone({ group_id, phone }) {
    return executeSQLQueryParameterized(`SELECT * FROM WA_CONTACTS WHERE group_id = ? AND phone = ? LIMIT 1`, [
        group_id,
        phone,
    ])
        .then((result) => (result.length > 0 ? result[0] : false))
        .catch((error) => {
            logger.error(`getWaContactByGroupAndPhone: ${error}`);
            return false;
        });
}

function addWaContact({
    group_id,
    user_id = null,
    name = null,
    email = null,
    phone,
    notes = null,
    source = "manual",
    created_by = null,
}) {
    const now = formatAppDateTime();
    return executeSQLQueryParameterized(
        `INSERT INTO WA_CONTACTS
            (group_id, user_id, name, email, phone, notes, source, active, created_by, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        [group_id, user_id, name, email, phone, notes, source, created_by, created_by, now, now],
    )
        .then((result) => result.insertId)
        .catch((error) => {
            logger.error(`addWaContact: ${error}`);
            throw error;
        });
}

async function addOrReactivateWaContact(payload) {
    const existing = await getWaContactByGroupAndPhone({ group_id: payload.group_id, phone: payload.phone });
    if (existing && Number(existing.active) === 1) {
        const error = new Error("DUPLICATE_PHONE");
        error.code = "DUPLICATE_PHONE";
        throw error;
    }
    if (existing && Number(existing.active) === 0) {
        const now = formatAppDateTime();
        await executeSQLQueryParameterized(
            `UPDATE WA_CONTACTS
             SET user_id=?, name=?, email=?, notes=?, source=?, active=1, updated_by=?, updated_at=?
             WHERE id=?`,
            [
                payload.user_id || null,
                payload.name || null,
                payload.email || null,
                payload.notes || null,
                payload.source || "manual",
                payload.created_by || null,
                now,
                existing.id,
            ],
        );
        return existing.id;
    }
    return addWaContact(payload);
}

function updateWaContactById({ id, user_id = null, name = null, email = null, phone, notes = null, updated_by = null }) {
    const now = formatAppDateTime();
    return executeSQLQueryParameterized(
        `UPDATE WA_CONTACTS SET user_id=?, name=?, email=?, phone=?, notes=?, updated_by=?, updated_at=? WHERE id=?`,
        [user_id, name, email, phone, notes, updated_by, now, id],
    ).catch((error) => {
        logger.error(`updateWaContactById: ${error}`);
        throw error;
    });
}

function softDeleteWaContactById({ id }) {
    return executeSQLQueryParameterized(`UPDATE WA_CONTACTS SET active=0 WHERE id=?`, [id]).catch((error) => {
        logger.error(`softDeleteWaContactById: ${error}`);
        throw error;
    });
}

function getActivePhonesByGroupId({ group_id }) {
    return executeSQLQueryParameterized(
        `SELECT id, name, email, phone, notes FROM WA_CONTACTS WHERE group_id = ? AND active = 1 ORDER BY id`,
        [group_id],
    ).catch((error) => {
        logger.error(`getActivePhonesByGroupId: ${error}`);
        return [];
    });
}

function getAllActiveWaContactsByGroupId({ group_id }) {
    return executeSQLQueryParameterized(
        `SELECT name, phone, email, notes, source FROM WA_CONTACTS WHERE group_id = ? AND active = 1 ORDER BY id`,
        [group_id],
    ).catch((error) => {
        logger.error(`getAllActiveWaContactsByGroupId: ${error}`);
        return [];
    });
}

module.exports = {
    getWaContactsByGroupId,
    countWaContactsByGroupId,
    getWaContactById,
    getWaContactByGroupAndPhone,
    addWaContact,
    addOrReactivateWaContact,
    updateWaContactById,
    softDeleteWaContactById,
    getActivePhonesByGroupId,
    getAllActiveWaContactsByGroupId,
};

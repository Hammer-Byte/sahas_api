const { executeSQLQueryParameterized } = require("../libs/db");
const { logger } = require("sahas_utils");
const { formatAppDateTime } = require("../utils");

function getAllWaContactGroups() {
    return executeSQLQueryParameterized(
        `SELECT g.*,
            (SELECT COUNT(*) FROM WA_CONTACTS c WHERE c.group_id = g.id AND c.active = 1) AS contact_count
         FROM WA_CONTACT_GROUPS g
         WHERE g.active = 1
         ORDER BY g.name`,
    ).catch((error) => {
        logger.error(`getAllWaContactGroups: ${error}`);
        return [];
    });
}

function getWaContactGroupById({ id }) {
    return executeSQLQueryParameterized(
        `SELECT g.*,
            (SELECT COUNT(*) FROM WA_CONTACTS c WHERE c.group_id = g.id AND c.active = 1) AS contact_count
         FROM WA_CONTACT_GROUPS g
         WHERE g.id = ?`,
        [id],
    )
        .then((result) => (result.length > 0 ? result[0] : false))
        .catch((error) => {
            logger.error(`getWaContactGroupById: ${error}`);
            return false;
        });
}

function addWaContactGroup({
    name,
    description = null,
    created_from = "manual",
    audience = "student",
    created_by = null,
}) {
    const now = formatAppDateTime();
    return executeSQLQueryParameterized(
        `INSERT INTO WA_CONTACT_GROUPS
            (name, description, created_from, audience, active, created_by, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        [name, description, created_from, audience, created_by, created_by, now, now],
    )
        .then((result) => result.insertId)
        .catch((error) => {
            logger.error(`addWaContactGroup: ${error}`);
            throw error;
        });
}

function updateWaContactGroupById({ id, name, description = null, active = true, updated_by = null }) {
    const now = formatAppDateTime();
    return executeSQLQueryParameterized(
        `UPDATE WA_CONTACT_GROUPS SET name=?, description=?, active=?, updated_by=?, updated_at=? WHERE id=?`,
        [name, description, active ? 1 : 0, updated_by, now, id],
    ).catch((error) => {
        logger.error(`updateWaContactGroupById: ${error}`);
        throw error;
    });
}

function softDeleteWaContactGroupById({ id, updated_by = null }) {
    const now = formatAppDateTime();
    return executeSQLQueryParameterized(
        `UPDATE WA_CONTACT_GROUPS SET active=0, updated_by=?, updated_at=? WHERE id=?`,
        [updated_by, now, id],
    ).catch((error) => {
        logger.error(`softDeleteWaContactGroupById: ${error}`);
        throw error;
    });
}

module.exports = {
    getAllWaContactGroups,
    getWaContactGroupById,
    addWaContactGroup,
    updateWaContactGroupById,
    softDeleteWaContactGroupById,
};

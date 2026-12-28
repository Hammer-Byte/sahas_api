require("dotenv").config();

const { allowTraffic } = require("./server");
const { logger } = require("sahas_utils");
const { generateDBTables } = require("./libs/db");
const { startPaymentOrderReconciler } = require("./libs/reconcile_payment_orders");
const { startUsageTracking } = require("./libs/usage_socket");

// Test and Prepare Required Tables
(async () => {
    await generateDBTables()
        .then(() => logger.success("Database Ready"))
        .then(allowTraffic)
        .then((server) => startUsageTracking(server))
        .then(() => startPaymentOrderReconciler())
        .catch((error) => logger.error(`Failed To Prepare Database ${error}`));
})();

const configService = require("../services/config.service");

const getConfig = async (req, res) => {
  try {
    const config = await configService.getPublicConfig();
    res.status(200).json(config);
  } catch (error) {
    console.error("Error in getConfig:", error.message);
    res.status(500).json({ error: "Failed to load configuration" });
  }
};

module.exports = { getConfig };

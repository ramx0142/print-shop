const path = require('path');

// On most hosts the project folder itself is fine. On platforms with a
// separate persistent volume (Fly.io, Render disks, etc.), set DATA_DIR to
// that volume's mount path so data.db and uploads/ survive restarts/redeploys
// instead of living on the throwaway container filesystem.
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..');

module.exports = { DATA_DIR };

const express = require('express');
const router = express.Router();
const db = require('../services/db');

// GET /api/analytics — real aggregated numbers derived from data/places.json
router.get('/', (req, res) => {
  res.json(db.getAnalytics());
});

module.exports = router;

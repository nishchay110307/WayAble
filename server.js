require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const placesRoutes = require('./routes/places');
const scanRoutes = require('./routes/scan');
const analyticsRoutes = require('./routes/analytics');
const apiV1Routes = require('./routes/apiV1');
const routeRoutes = require('./routes/route');
const geocodeRoutes = require('./routes/geocode');

const app = express();
const PORT = process.env.PORT || 3000;

// Make sure the uploads folder exists (first run won't have it)
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

app.use(cors());
app.use(express.json());

// Serve uploaded photos and the frontend
app.use('/uploads', express.static(uploadsDir));
app.use(express.static(path.join(__dirname, 'public')));

// API routes
app.use('/api/places', placesRoutes);
app.use('/api/scan', scanRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/v1', apiV1Routes);
app.use('/api/route', routeRoutes);
app.use('/api/geocode', geocodeRoutes);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', geminiEnabled: !!process.env.GEMINI_API_KEY });
});

// Basic error handler (catches multer errors, bad JSON, etc.)
app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: err.message || 'Something went wrong' });
});

app.listen(PORT, () => {
  console.log(`WayAble running at http://localhost:${PORT}`);
  console.log(`Gemini vision: ${process.env.GEMINI_API_KEY ? 'enabled' : 'disabled (scans will run in demo mode — set GEMINI_API_KEY to enable real AI analysis)'}`);
});

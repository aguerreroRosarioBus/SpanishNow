const multer = require('multer');
const { fail } = require('../services/legalDocuments');
const { MAX_PHOTO_BYTES } = require('../services/teacherStorefront');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });

// Una foto en memoria (campo «photo»), de hasta 5 MB.
module.exports = (req, res, next) => upload.single('photo')(req, res, error => {
  if (!error) return next();
  next(error.code === 'LIMIT_FILE_SIZE' ? fail(413, 'photo_too_large') : fail(400, 'validation_failed', { fields: ['photo'] }));
});

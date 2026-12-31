const cloudinary = require('../config/cloudinary');
const { TeacherClassSettings } = require('../models');
const catalog = require('./classCatalog');
const { fail, invalid } = require('./legalDocuments');

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

// El tipo sale del contenido del archivo, no del nombre ni del tipo que declara el navegador.
function isPhoto(buffer) {
  const text = (from, to) => buffer.subarray(from, to).toString('latin1');
  return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
    (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) ||
    (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP');
}

function websiteUrl(value) {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 300) throw invalid(['websiteUrl']);
  let url;
  try { url = new URL(value.trim()); } catch { throw invalid(['websiteUrl']); }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) throw invalid(['websiteUrl']);
  return url.toString();
}

async function savePhoto(user, file) {
  const row = await catalog.settings(user); // también rechaza a quien no es docente
  if (!file || !isPhoto(file.buffer)) throw invalid(['photo']);
  if (!cloudinary.canUpload()) throw fail(503, 'photo_upload_failed');
  let photoUrl;
  try {
    const result = await cloudinary.uploadFromBuffer(file.buffer, { folder: 'spanishnow/teachers', resource_type: 'image',
      transformation: [{ width: 800, height: 800, crop: 'limit' }] });
    photoUrl = result?.secure_url;
  } catch (error) { console.warn('Teacher photo upload failed:', error.message); }
  if (typeof photoUrl !== 'string' || !photoUrl || photoUrl.length > 500) throw fail(502, 'photo_upload_failed');
  return row.update({ photoUrl });
}
async function removePhoto(user) { return (await catalog.settings(user)).update({ photoUrl: null }); }

/** Lo que ve el alumno del docente: solo datos públicos. */
const present = row => ({ photoUrl: row?.photoUrl ?? null, websiteUrl: row?.websiteUrl ?? null, acceptsPayoneer: Boolean(row?.payoneerEnabled) });
async function publicFields(teacherId) { return present(await TeacherClassSettings.findByPk(teacherId)); }

module.exports = { MAX_PHOTO_BYTES, websiteUrl, savePhoto, removePhoto, present, publicFields };

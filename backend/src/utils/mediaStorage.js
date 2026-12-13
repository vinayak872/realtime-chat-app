import crypto from 'crypto';
import fs from 'fs';
import axios from 'axios';

/**
 * Resolves uploaded file to a Cloudinary secure URL when CLOUDINARY_* env vars
 * are configured, or falls back to local /uploads/<filename> storage.
 */
export const resolveUploadedFileUrl = async (file) => {
  if (!file) return null;

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (cloudName && apiKey && apiSecret && file.path && fs.existsSync(file.path)) {
    try {
      const timestamp = Math.floor(Date.now() / 1000);
      const folder = process.env.CLOUDINARY_FOLDER || 'kluchat_uploads';
      const paramsToSign = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
      const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

      const fileBuffer = fs.readFileSync(file.path);
      const blob = new Blob([fileBuffer], { type: file.mimetype || 'application/octet-stream' });
      const formData = new FormData();
      formData.append('file', blob, file.originalname || file.filename);
      formData.append('api_key', apiKey);
      formData.append('timestamp', String(timestamp));
      formData.append('folder', folder);
      formData.append('signature', signature);

      const response = await axios.post(
        `https://api.cloudinary.com/v1_1/${cloudName}/auto/upload`,
        formData
      );

      // Remove local temp file once safely stored in Cloudinary
      fs.unlink(file.path, () => {});
      return response.data.secure_url;
    } catch (error) {
      console.warn('[MediaStorage] Cloudinary upload failed, falling back to local storage:', error.message);
    }
  }

  return `/uploads/${file.filename}`;
};

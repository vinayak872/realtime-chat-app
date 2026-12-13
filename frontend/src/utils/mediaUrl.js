export const getFullUrl = (url) => {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('blob:')) {
    return url;
  }
  const baseUrl = import.meta.env.VITE_API_URL?.replace('/api', '') || 'http://localhost:5000';
  return `${baseUrl}${url}`;
};

export const isImageFile = (fileType = '', fileName = '', fileUrl = '') => {
  if (fileType?.startsWith('image/')) return true;
  const target = (fileName || fileUrl || '').toLowerCase();
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/.test(target);
};

export const isVideoFile = (fileType = '', fileName = '', fileUrl = '') => {
  if (fileType?.startsWith('video/')) return true;
  const target = (fileName || fileUrl || '').toLowerCase();
  return /\.(mp4|webm|mov|ogg)$/.test(target);
};

export const formatDisappearingLabel = (seconds) => {
  if (!seconds) return 'Off';
  if (seconds === 60) return '1m';
  if (seconds === 3600) return '1h';
  if (seconds === 86400) return '24h';
  if (seconds === 604800) return '7d';
  return `${seconds}s`;
};

import React, { useState } from 'react';
import { Users } from 'lucide-react';
import { getFullUrl } from '../utils/mediaUrl';

const UserAvatar = ({
  src,
  name,
  isGroup = false,
  isOnline = false,
  sizeClass = 'w-11 h-11',
  innerRadius = 'rounded-[14px]',
  outerRadius = 'rounded-2xl',
  textSize = 'text-sm',
  ringGradient = 'from-emerald-500 to-cyan-500',
  dotBorder = 'border-[#0F172A]',
}) => {
  const [imgError, setImgError] = useState(false);
  const fullSrc = src && !imgError ? getFullUrl(src) : '';

  return (
    <div className="relative shrink-0">
      <div className={`${sizeClass} ${outerRadius} bg-gradient-to-tr ${ringGradient} p-0.5 shadow-sm`}>
        <div
          className={`w-full h-full ${innerRadius} bg-[#0B0F19] text-white font-bold flex items-center justify-center ${textSize} overflow-hidden`}
        >
          {fullSrc ? (
            <img
              src={fullSrc}
              alt={name || 'Avatar'}
              onError={() => setImgError(true)}
              className="w-full h-full object-cover"
            />
          ) : isGroup ? (
            <Users className="w-1/2 h-1/2 text-cyan-400" />
          ) : (
            (name?.charAt(0) || '?').toUpperCase()
          )}
        </div>
      </div>
      {isOnline && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 ${dotBorder}`}
        />
      )}
    </div>
  );
};

export default UserAvatar;

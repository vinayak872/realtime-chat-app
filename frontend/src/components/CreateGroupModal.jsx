import React, { useState, useContext } from 'react';
import { ChatContext } from '../context/ChatContext';
import { groupService } from '../services/api';
import UserAvatar from './UserAvatar';
import { X, Users, Check } from 'lucide-react';

const CreateGroupModal = ({ allUsers, onClose, onGroupCreated }) => {
  const { chats } = useContext(ChatContext);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  // Prefer accepted friends first, then remaining users
  const acceptedIds = new Set(chats.map((c) => Number(c.otherUser?.id)));
  const candidates = [...allUsers].sort((a, b) => {
    const aAcc = acceptedIds.has(Number(a.id)) ? 0 : 1;
    const bAcc = acceptedIds.has(Number(b.id)) ? 0 : 1;
    return aAcc - bAcc;
  });

  const toggleUser = (uid) => {
    setSelectedIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter a group name');
      return;
    }
    if (selectedIds.length === 0) {
      setError('Select at least 1 member');
      return;
    }

    setCreating(true);
    setError('');
    try {
      const res = await groupService.createGroup({
        name: name.trim(),
        description: description.trim(),
        memberIds: selectedIds,
      });
      if (res.data?.group) {
        onGroupCreated(res.data.group);
      }
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to create group');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
      <div className="w-full max-w-md rounded-3xl bg-[#0F172A] border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="p-5 border-b border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-cyan-400" />
            <h2 className="text-lg font-bold text-white">New Group Chat</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">Group Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Project Team"
              maxLength={80}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">Description (optional)</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is this group about?"
              maxLength={150}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-300 mb-2">
              Select Members ({selectedIds.length} selected)
            </p>
            <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
              {candidates.map((u) => {
                const isSelected = selectedIds.includes(u.id);
                return (
                  <button
                    type="button"
                    key={u.id}
                    onClick={() => toggleUser(u.id)}
                    className={`w-full p-2.5 rounded-xl flex items-center justify-between text-left border transition ${
                      isSelected
                        ? 'bg-cyan-500/15 border-cyan-500/40'
                        : 'bg-white/5 border-transparent hover:bg-white/10'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <UserAvatar
                        src={u.profilePicture}
                        name={u.username}
                        sizeClass="w-9 h-9"
                        outerRadius="rounded-xl"
                        innerRadius="rounded-[10px]"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">{u.username}</p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {acceptedIds.has(Number(u.id)) ? 'Connected friend' : u.email}
                        </p>
                      </div>
                    </div>
                    <div
                      className={`w-5 h-5 rounded-md flex items-center justify-center border ${
                        isSelected
                          ? 'bg-cyan-500 border-cyan-400 text-white'
                          : 'border-white/20'
                      }`}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5" />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 text-white text-xs font-semibold transition disabled:opacity-50"
            >
              {creating ? 'Creating...' : 'Create Group'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CreateGroupModal;

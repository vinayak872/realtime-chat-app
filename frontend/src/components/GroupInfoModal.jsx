import React, { useState, useContext, useEffect, useRef } from 'react';
import { AuthContext } from '../context/AuthContext';
import { ChatContext } from '../context/ChatContext';
import { authService, groupService } from '../services/api';
import UserAvatar from './UserAvatar';
import {
  X,
  Users,
  UserPlus,
  LogOut,
  Trash2,
  Shield,
  Pencil,
  Camera,
  Save,
  Search,
  Check,
} from 'lucide-react';

const GroupInfoModal = ({ group, onClose }) => {
  const { user } = useContext(AuthContext);
  const {
    setGroups,
    setCurrentChat,
    incomingGroupRequests,
    setIncomingGroupRequests,
  } = useContext(ChatContext);
  const [allUsers, setAllUsers] = useState([]);
  const [showAdd, setShowAdd] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState(group.name || '');
  const [editDescription, setEditDescription] = useState(group.description || '');
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarPreview, setAvatarPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const avatarInputRef = useRef(null);

  const isAdmin = Number(group.adminId) === Number(user?.id);
  const memberIds = new Set((group.members || []).map((m) => Number(m.id)));

  useEffect(() => {
    setEditName(group.name || '');
    setEditDescription(group.description || '');
  }, [group.name, group.description]);

  useEffect(() => {
    if (isAdmin && showAdd && allUsers.length === 0) {
      authService
        .getAllUsers()
        .then((res) => setAllUsers(res.data.users || []))
        .catch(() => {});
    }
  }, [isAdmin, showAdd, allUsers.length]);

  const handleAvatarChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
  };

  const handleSaveGroupDetails = async (e) => {
    e.preventDefault();
    if (!editName.trim()) {
      setError('Group name cannot be empty');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('name', editName.trim());
      formData.append('description', editDescription.trim());
      if (avatarFile) {
        formData.append('avatar', avatarFile);
      }

      const res = await groupService.updateGroup(group.id, formData);
      if (res.data?.group) {
        setGroups((prev) =>
          prev.map((g) => (Number(g.id) === Number(group.id) ? res.data.group : g))
        );
        setCurrentChat(res.data.group);
      }
      setIsEditing(false);
      setAvatarFile(null);
      setAvatarPreview(null);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update group');
    } finally {
      setBusy(false);
    }
  };

  const handleAddMember = async (memberId) => {
    setBusy(true);
    setError('');
    try {
      const res = await groupService.addMembers(group.id, [memberId]);
      if (res.data?.group) {
        setGroups((prev) =>
          prev.map((g) => (Number(g.id) === Number(group.id) ? res.data.group : g))
        );
        setCurrentChat(res.data.group);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to add member');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveOrLeave = async (memberId) => {
    const isSelf = Number(memberId) === Number(user?.id);
    if (!window.confirm(isSelf ? 'Leave this group?' : 'Remove this member from the group?')) {
      return;
    }

    setBusy(true);
    setError('');
    try {
      const res = await groupService.removeMember(group.id, memberId);
      if (isSelf || res.data?.groupDeleted) {
        setGroups((prev) => prev.filter((g) => Number(g.id) !== Number(group.id)));
        setCurrentChat(null);
        onClose();
      } else if (res.data?.group) {
        setGroups((prev) =>
          prev.map((g) => (Number(g.id) === Number(group.id) ? res.data.group : g))
        );
        setCurrentChat(res.data.group);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update membership');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteGroup = async () => {
    if (
      !window.confirm(
        `Permanently delete "${group.name}" for all members? All group messages will be lost.`
      )
    ) {
      return;
    }

    setBusy(true);
    setError('');
    try {
      await groupService.deleteGroup(group.id);
      setGroups((prev) => prev.filter((g) => Number(g.id) !== Number(group.id)));
      setCurrentChat(null);
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to delete group');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveJoin = async (requestId) => {
    setBusy(true);
    setError('');
    try {
      const res = await groupService.approveJoinRequest(requestId);
      setIncomingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
      if (res.data?.group) {
        setGroups((prev) =>
          prev.map((g) => (Number(g.id) === Number(group.id) ? res.data.group : g))
        );
        setCurrentChat(res.data.group);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to approve request');
    } finally {
      setBusy(false);
    }
  };

  const handleDeclineJoin = async (requestId) => {
    setBusy(true);
    setError('');
    try {
      await groupService.rejectJoinRequest(requestId);
      setIncomingGroupRequests((prev) => prev.filter((r) => Number(r.id) !== Number(requestId)));
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to decline request');
    } finally {
      setBusy(false);
    }
  };

  const pendingJoinReqs = isAdmin
    ? incomingGroupRequests.filter((r) => Number(r.groupId) === Number(group.id))
    : [];

  const nonMembers = allUsers
    .filter((u) => !memberIds.has(Number(u.id)))
    .filter(
      (u) =>
        u.username.toLowerCase().includes(memberSearch.toLowerCase()) ||
        u.email.toLowerCase().includes(memberSearch.toLowerCase())
    );

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
      <div className="w-full max-w-md rounded-3xl bg-[#0F172A] border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="p-5 border-b border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Users className="w-5 h-5 text-cyan-400 shrink-0" />
            <h2 className="text-lg font-bold text-white truncate">
              {isEditing ? 'Edit Group' : group.name}
            </h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {isAdmin && !isEditing && (
              <button
                onClick={() => setIsEditing(true)}
                className="p-1.5 rounded-xl text-slate-300 hover:text-emerald-400 hover:bg-white/10 transition"
                title="Edit group name, description & photo"
              >
                <Pencil className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          )}

          {isEditing ? (
            <form onSubmit={handleSaveGroupDetails} className="space-y-4">
              <div className="flex flex-col items-center gap-2">
                <div
                  className="relative group cursor-pointer"
                  onClick={() => avatarInputRef.current?.click()}
                >
                  <UserAvatar
                    src={avatarPreview || group.avatar}
                    name={editName || group.name}
                    isGroup
                    sizeClass="w-20 h-20"
                    outerRadius="rounded-2xl"
                    innerRadius="rounded-[14px]"
                    ringGradient="from-cyan-500 to-indigo-500"
                  />
                  <div className="absolute inset-0 rounded-2xl bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                    <Camera className="w-5 h-5 text-white" />
                  </div>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleAvatarChange}
                    className="hidden"
                  />
                </div>
                <p className="text-[11px] text-slate-400">Click icon to change group photo</p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Group Name
                </label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  maxLength={100}
                  className="w-full px-3.5 py-2 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Description
                </label>
                <input
                  type="text"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  maxLength={255}
                  placeholder="Describe this group..."
                  className="w-full px-3.5 py-2 rounded-xl bg-[#0B0F19] border border-white/10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    setEditName(group.name || '');
                    setEditDescription(group.description || '');
                    setAvatarFile(null);
                    setAvatarPreview(null);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{busy ? 'Saving...' : 'Save Group'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="flex items-center gap-3 p-3 rounded-2xl bg-white/5 border border-white/5">
              <UserAvatar
                src={group.avatar}
                name={group.name}
                isGroup
                sizeClass="w-12 h-12"
                ringGradient="from-cyan-500 to-indigo-500"
              />
              <div className="min-w-0 flex-1">
                <h3 className="font-bold text-sm text-white truncate">{group.name}</h3>
                <p className="text-xs text-slate-400 truncate">
                  {group.description || 'No description'}
                </p>
              </div>
            </div>
          )}

          {/* Pending Join Requests (Admin Only) */}
          {isAdmin && pendingJoinReqs.length > 0 && (
            <div className="p-3 rounded-2xl bg-cyan-500/10 border border-cyan-500/25 space-y-2">
              <p className="text-[11px] font-semibold text-cyan-300 uppercase tracking-wider">
                Pending Join Requests ({pendingJoinReqs.length})
              </p>
              <div className="space-y-1.5">
                {pendingJoinReqs.map((req) => (
                  <div
                    key={req.id}
                    className="flex items-center justify-between gap-2 bg-[#0B0F19]/80 p-2 rounded-xl"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <UserAvatar
                        src={req.user?.profilePicture}
                        name={req.user?.username}
                        sizeClass="w-7 h-7"
                        outerRadius="rounded-lg"
                        innerRadius="rounded-[6px]"
                        textSize="text-[11px]"
                      />
                      <span className="text-xs font-medium text-white truncate">
                        {req.user?.username}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => handleApproveJoin(req.id)}
                        disabled={busy}
                        className="px-2 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" />
                        <span>Approve</span>
                      </button>
                      <button
                        onClick={() => handleDeclineJoin(req.id)}
                        disabled={busy}
                        className="p-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400"
                        title="Decline"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Members Section */}
          <div className="flex items-center justify-between pt-1">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
              Members ({group.members?.length || 0})
            </p>
            {isAdmin && (
              <button
                onClick={() => {
                  setShowAdd(!showAdd);
                  setMemberSearch('');
                }}
                className="px-2.5 py-1 rounded-lg bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 text-xs font-semibold flex items-center gap-1 transition"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{showAdd ? 'Done' : 'Add Members'}</span>
              </button>
            )}
          </div>

          {showAdd && isAdmin && (
            <div className="p-3 rounded-2xl bg-[#0B0F19] border border-white/10 space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Search people to add..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {nonMembers.length === 0 ? (
                  <p className="text-xs text-slate-500 py-1">No matching users to add.</p>
                ) : (
                  nonMembers.map((u) => (
                    <div key={u.id} className="flex items-center justify-between py-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <UserAvatar
                          src={u.profilePicture}
                          name={u.username}
                          sizeClass="w-7 h-7"
                          outerRadius="rounded-lg"
                          innerRadius="rounded-[6px]"
                          textSize="text-[11px]"
                        />
                        <span className="text-xs text-white truncate">{u.username}</span>
                      </div>
                      <button
                        onClick={() => handleAddMember(u.id)}
                        disabled={busy}
                        className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 text-[11px] font-semibold shrink-0"
                      >
                        + Add
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          <div className="space-y-2">
            {(group.members || []).map((member) => {
              const isSelf = Number(member.id) === Number(user?.id);
              return (
                <div
                  key={member.id}
                  className="p-2.5 rounded-xl bg-white/5 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      src={member.profilePicture}
                      name={member.username}
                      isOnline={member.status === 'online'}
                      sizeClass="w-9 h-9"
                      outerRadius="rounded-xl"
                      innerRadius="rounded-[10px]"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">
                        {member.username}{' '}
                        {isSelf && <span className="text-xs text-slate-400">(You)</span>}
                      </p>
                      {member.role === 'admin' && (
                        <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400 font-semibold">
                          <Shield className="w-3 h-3" /> Admin
                        </span>
                      )}
                    </div>
                  </div>

                  {isAdmin && !isSelf && (
                    <button
                      onClick={() => handleRemoveOrLeave(member.id)}
                      disabled={busy}
                      className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15 transition"
                      title="Remove member"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer Actions: Leave Group + Delete Group (Admin) */}
        <div className="p-4 border-t border-white/10 shrink-0 space-y-2">
          <button
            onClick={() => handleRemoveOrLeave(user?.id)}
            disabled={busy}
            className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-amber-500/15 text-slate-300 hover:text-amber-300 text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50"
          >
            <LogOut className="w-4 h-4" />
            <span>Leave Group</span>
          </button>

          {isAdmin && (
            <button
              onClick={handleDeleteGroup}
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete Group</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default GroupInfoModal;

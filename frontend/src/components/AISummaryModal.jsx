import React from 'react';
import { X, Sparkles, CheckCircle2, ListChecks } from 'lucide-react';

const AISummaryModal = ({ data, loading, error, onClose }) => {
  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
      <div className="w-full max-w-md rounded-3xl bg-[#0F172A] border border-white/10 shadow-2xl overflow-hidden">
        <div className="p-5 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-violet-500 to-cyan-500 flex items-center justify-center">
              <Sparkles className="w-4 h-4 text-white" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">AI Conversation Summary</h2>
              {data?.source && (
                <p className="text-[10px] text-cyan-400 uppercase tracking-wider font-semibold">
                  Engine: {data.source}
                </p>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          {loading ? (
            <div className="py-10 flex flex-col items-center gap-3 text-slate-400">
              <div className="w-8 h-8 border-2 border-violet-500/30 border-t-violet-400 rounded-full animate-spin" />
              <p className="text-xs">Analyzing recent conversation...</p>
            </div>
          ) : error ? (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-300">
              {error}
            </div>
          ) : data ? (
            <>
              <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10">
                <p className="text-xs font-semibold text-violet-300 mb-1">Overview</p>
                <p className="text-sm text-slate-200 leading-relaxed">{data.summary}</p>
              </div>

              {data.highlights?.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    Key Highlights
                  </p>
                  <ul className="space-y-1.5">
                    {data.highlights.map((h, i) => (
                      <li
                        key={i}
                        className="text-xs text-slate-300 bg-white/5 px-3 py-2 rounded-xl border border-white/5"
                      >
                        {h}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {data.actionItems?.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-slate-300 flex items-center gap-1.5 mb-2">
                    <ListChecks className="w-3.5 h-3.5 text-cyan-400" />
                    Action Items
                  </p>
                  <ul className="space-y-1.5">
                    {data.actionItems.map((item, i) => (
                      <li
                        key={i}
                        className="text-xs text-cyan-200 bg-cyan-500/10 px-3 py-2 rounded-xl border border-cyan-500/20"
                      >
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export default AISummaryModal;

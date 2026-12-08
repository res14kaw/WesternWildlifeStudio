'use strict';

import React, { useState } from 'react';
import './obsidian-studio.css';

export default function ObsidianStudioWorkspace() {
  const [vaultOpen, setVaultOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('storyboard');
  const [scriptText, setScriptText] = useState('[ARTHUR]\\nWelcome to Western Wildlife Studio!\\n[BARNABY]\\nWhere are my snacks?');
  const [isPolishing, setIsPolishing] = useState(false);
  const [seasonQueue] = useState(Array.from({ length: 20 }, (_, i) => ({ id: i + 1, title: `Episode ${i + 1}: Wilderness Shenanigans`, status: i === 0 ? 'Ready' : 'Queued' })));
  const [auditLogs, setAuditLogs] = useState([]);

  const handleMagicPolish = async () => {
    setIsPolishing(true);
    setTimeout(() => {
      setScriptText(`[TITLE] The Great Forest Heist: Season 1 Special\\n[THUMBNAIL] Arthur & Barnaby staring in disbelief at empty honey jars!\\n[ACT 1]\\n[NARRATOR] The morning sun rises over Whispering Pines...\\n[ARTHUR] (adjusting glasses) Who touched my research notes?\\n[BARNABY] (innocently) Oink! I was just editing the script!`);
      setIsPolishing(false);
    }, 1000);
  };

  const handleAuditionVoice = (castName) => {
    setAuditLogs(prev => [`[Audio] Audition voice played for ${castName}`, ...prev]);
  };
  return (
    <div className="studio-obsidian-container">
      <header className="studio-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <span style={{ fontSize: '20px', fontWeight: '800', background: 'linear-gradient(135deg, #F59E0B, #06B6D4)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
            WESTERN WILDLIFE STUDIO 2.0
          </span>
          <span className="health-badge health-badge-green">🟢 Self-Healing Watchdog Active</span>
        </div>
        <div>
      <main className="studio-center-stage">
      <aside className="studio-right-rail">
        <h3 style={{ fontSize: '14px', textTransform: 'uppercase', letterSpacing: '1px', color: '#9CA3AF', marginBottom: '16px' }}>
          Production & Export
        </h3>
        
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '24px' }}>
          <button className="studio-button" onClick={handleRenderEpisode}>
            🎬 Render 1080p Episode
          </button>
          <button className="studio-button studio-button-cyan" onClick={handleAutoExtractShort}>
            📱 Auto-Extract Viral 9:16 Short
          </button>
        </div>

        <h3 style={{ fontSize: '14px', textTransform: 'uppercase', letterSpacing: '1px', color: '#9CA3AF', marginBottom: '12px' }}>
          Season 1 (20-Episode Queue)
        </h3>
        <div style={{ background: '#181C28', border: '1px solid #23293D', borderRadius: '8px', maxHeight: '280px', overflowY: 'auto', padding: '8px' }}>
          {seasonQueue.map(ep => (
            <div key={ep.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', borderBottom: '1px solid #23293D', fontSize: '12px' }}>
              <span>{ep.title}</span>
              <span className={`health-badge ${ep.status === 'Ready' ? 'health-badge-green' : 'health-badge-amber'}`}>{ep.status}</span>
            </div>
          ))}
        </div>

        <h3 style={{ fontSize: '14px', textTransform: 'uppercase', letterSpacing: '1px', color: '#9CA3AF', margin: '24px 0 12px' }}>
          AISupervisor Audit Log
        </h3>
        <div style={{ background: '#080A0F', border: '1px solid #23293D', borderRadius: '8px', padding: '10px', fontSize: '11px', color: '#34D399', fontFamily: 'monospace', minHeight: '100px', maxHeight: '150px', overflowY: 'auto' }}>
          {auditLogs.length === 0 ? '▶ Watchdog active. All systems nominal.' : auditLogs.map((log, idx) => <div key={idx} style={{ marginBottom: '4px' }}>{log}</div>)}
        </div>
      </aside>

      <div className={`studio-vault-modal ${vaultOpen ? '' : 'studio-vault-closed'}`}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
          <h2 style={{ fontSize: '18px', margin: 0 }}>⚙️ AI Brain Vault & Settings</h2>
          <button className="studio-button" style={{ padding: '6px 12px' }} onClick={() => setVaultOpen(false)}>✕ Close</button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#9CA3AF', marginBottom: '6px' }}>Google AI Studio Key (Gemini 2.5 Flash)</label>
            <input type="password" defaultValue="AIzaSy_MockGoogleStudioKey_Configured" style={{ width: '100%', background: '#181C28', border: '1px solid #23293D', color: '#fff', padding: '10px', borderRadius: '6px' }} />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#9CA3AF', marginBottom: '6px' }}>OpenRouter Free Models Router Key</label>
            <input type="password" defaultValue="sk-or-v1_MockOpenRouterKey_Configured" style={{ width: '100%', background: '#181C28', border: '1px solid #23293D', color: '#fff', padding: '10px', borderRadius: '6px' }} />
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '12px', color: '#9CA3AF', marginBottom: '6px' }}>Local Ollama Host URL</label>
            <input type="text" defaultValue="http://localhost:11434" style={{ width: '100%', background: '#181C28', border: '1px solid #23293D', color: '#fff', padding: '10px', borderRadius: '6px' }} />
          </div>

          <hr style={{ borderColor: '#23293D', margin: '8px 0' }} />

          <h3 style={{ fontSize: '14px', margin: '0 0 8px' }}>Provider Health Status</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Gemini 2.5 Flash</span>
              <span className="health-badge health-badge-green">🟢 Active (Primary)</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>OpenRouter Free Router</span>
              <span className="health-badge health-badge-green">🟢 Ready (Failover)</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Local Ollama (Llama 3)</span>
              <span className="health-badge health-badge-green">🟢 Online (Offline Safe)</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Kokoro TTS Engine</span>
              <span className="health-badge health-badge-green">🟢 Loaded</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Rhubarb Lip-Sync</span>
              <span className="health-badge health-badge-green">🟢 Loaded</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

        <div style={{ display: 'flex', gap: '12px', marginBottom: '12px' }}>
          <button className={`studio-button ${activeTab === 'storyboard' ? '' : 'studio-button-cyan'}`} onClick={() => setActiveTab('storyboard')} style={{ fontSize: '13px' }}>
            🎬 16:9 Cinema Preview
          </button>
          <button className={`studio-button ${activeTab === 'script' ? '' : 'studio-button-cyan'}`} onClick={() => setActiveTab('script')} style={{ fontSize: '13px' }}>
            📝 Sitcom Script Editor
          </button>
        </div>

        {activeTab === 'storyboard' ? (
          <div style={{ flex: 1, background: '#000', border: '1px solid #23293D', borderRadius: '8px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
            <div style={{ position: 'absolute', top: '16px', left: '16px', background: 'rgba(0,0,0,0.7)', padding: '6px 12px', borderRadius: '4px', fontSize: '12px', color: '#34D399' }}>
              ● LIVE PREVIEW • 1920x1080 @ 60FPS
            </div>
            <div style={{ textAlign: 'center', color: '#9CA3AF' }}>
              <div style={{ fontSize: '48px', marginBottom: '12px' }}>🐻🌲🎬</div>
              <p style={{ fontSize: '16px', fontWeight: '600' }}>Western Wildlife Studio Cinema Engine</p>
              <p style={{ fontSize: '12px', color: '#6B7280' }}>Timeline scrubber, audio waveform, and self-healing compositor ready.</p>
            </div>
            <div style={{ position: 'absolute', bottom: '16px', left: '16px', right: '16px', height: '8px', background: '#1E2330', borderRadius: '4px', overflow: 'hidden' }}>
              <div style={{ width: '35%', height: '100%', background: 'linear-gradient(90deg, #F59E0B, #06B6D4)' }}></div>
            </div>
          </div>
        ) : (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '13px', color: '#9CA3AF' }}>Draft your comedy episode script or use AI Magic Polish.</span>
              <button className="studio-button" style={{ background: 'linear-gradient(135deg, #8B5CF6, #EC4899)', color: '#fff' }} onClick={handleMagicPolish} disabled={isPolishing}>
                {isPolishing ? '✨ Polishing & Expanding...' : '✨ AI Magic Polish & Expand'}
              </button>
            </div>
            <textarea
              style={{ flex: 1, background: '#12151E', color: '#F3F4F6', border: '1px solid #23293D', borderRadius: '8px', padding: '16px', fontFamily: 'monospace', fontSize: '14px', resize: 'none' }}
              value={scriptText}
              onChange={(e) => setScriptText(e.target.value)}
            />
          </div>
        )}
      </main>

          <button className="studio-button studio-button-cyan" onClick={() => setVaultOpen(true)}>
            ⚙️ AI Brain Vault & Settings
          </button>
        </div>
      </header>

      <aside className="studio-left-dock">
        <h3 style={{ fontSize: '14px', textTransform: 'uppercase', letterSpacing: '1px', color: '#9CA3AF', marginBottom: '16px' }}>
          Interactive Cast Cards
        </h3>
        {[
          { name: 'Arthur', role: 'Lead Researcher', badge: 'Smart' },
          { name: 'Sarah', role: 'Botanist & Guide', badge: 'Calm' },
          { name: 'Leo', role: 'Action Stunt Bear', badge: 'Energetic' },
          { name: 'Maya', role: 'Director & Editor', badge: 'Strict' },
          { name: 'Barnaby', role: 'Comic Relief Boar', badge: 'Snacks' }
        ].map(cast => (
          <div key={cast.name} style={{ background: '#181C28', border: '1px solid #23293D', borderRadius: '8px', padding: '12px', marginBottom: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <strong>{cast.name}</strong>
              <span style={{ fontSize: '11px', background: '#252B3B', padding: '2px 6px', borderRadius: '4px', color: '#06B6D4' }}>{cast.badge}</span>
            </div>
            <div style={{ fontSize: '12px', color: '#9CA3AF', marginBottom: '8px' }}>{cast.role}</div>
            <button className="studio-button" style={{ width: '100%', fontSize: '12px', padding: '6px' }} onClick={() => handleAuditionVoice(cast.name)}>
              ▶ Audition Voice
            </button>
          </div>
        ))}

        <h3 style={{ fontSize: '14px', textTransform: 'uppercase', letterSpacing: '1px', color: '#9CA3AF', margin: '24px 0 12px' }}>
          Backdrop Selector
        </h3>
        <select style={{ width: '100%', background: '#181C28', color: '#fff', border: '1px solid #23293D', padding: '10px', borderRadius: '6px' }}>
          <option>🌲 Whispering Pines Deep Forest</option>
          <option>🏔️ Rocky Mountain Summit Ridge</option>
          <option>🏜️ Sonoran Desert Caching Den</option>
          <option>🌊 Pacific Kelp Forest Cove</option>
        </select>
      </aside>


  const handleRenderEpisode = () => {
    setAuditLogs(prev => [`[Render] 1080p Episode render started via AISupervisor...`, ...prev]);
  };

  const handleAutoExtractShort = () => {
    setAuditLogs(prev => [`[Shorts] Auto-extracted 9:16 vertical viral short`, ...prev]);
  };

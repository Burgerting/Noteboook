import { useState } from 'react';
import { ExternalLink, Globe, Server, Plus, Trash2, Wifi } from 'lucide-react';

interface NasHostConfig {
  mode: 'lan' | 'tailscale';
  lanHost: string;
  tailscaleHost: string;
}

interface CustomToolLink {
  id: string;
  name: string;
  url: string;
}

const NAS_HOSTS_KEY = 'junhouse_nas_hosts';
const CUSTOM_TOOLS_KEY = 'junhouse_custom_tools';

const PUBLIC_TOOLS = [
  {
    name: '記帳記事本（Netlify 正式站）',
    desc: 'pokeman-syncapp.netlify.app',
    url: 'https://pokeman-syncapp.netlify.app',
  },
  {
    name: '記帳記事本（GitHub Pages 預覽）',
    desc: 'Burgerting.github.io/Noteboook',
    url: 'https://Burgerting.github.io/Noteboook/',
  },
  {
    name: '記帳記事本（GitHub 倉庫）',
    desc: 'github.com/Burgerting/Noteboook',
    url: 'https://github.com/Burgerting/Noteboook',
  },
  {
    name: '家庭旅遊行程網（Netlify）',
    desc: 'pokeman-family-trip.netlify.app',
    url: 'https://pokeman-family-trip.netlify.app',
  },
  {
    name: 'Netlify 部署後台',
    desc: 'app.netlify.com',
    url: 'https://app.netlify.com/',
  },
];

const NAS_SERVICES = [
  { name: '股票儀表板', port: 8080, desc: 'stock_web' },
  { name: '出遊足跡地圖', port: 8085, desc: 'travel_map' },
  { name: 'NAS 遙控面板', port: 8087, desc: 'nas_control' },
  { name: 'Dockge 容器管理', port: 8086, desc: 'dockge' },
];

function loadNasHosts(): NasHostConfig {
  try {
    const raw = localStorage.getItem(NAS_HOSTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        mode: parsed.mode === 'tailscale' ? 'tailscale' : 'lan',
        lanHost: String(parsed.lanHost || ''),
        tailscaleHost: String(parsed.tailscaleHost || ''),
      };
    }
  } catch {
    // ignore storage error
  }
  return { mode: 'lan', lanHost: '', tailscaleHost: '' };
}

function loadCustomTools(): CustomToolLink[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TOOLS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage error
  }
  return [];
}

export default function ToolsApp() {
  const [nasHosts, setNasHosts] = useState<NasHostConfig>(loadNasHosts);
  const [customTools, setCustomTools] = useState<CustomToolLink[]>(loadCustomTools);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');

  const updateNasHosts = (next: NasHostConfig) => {
    setNasHosts(next);
    try {
      localStorage.setItem(NAS_HOSTS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage error
    }
  };

  const activeHost = (nasHosts.mode === 'tailscale' ? nasHosts.tailscaleHost : nasHosts.lanHost).trim();

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newName.trim();
    let url = newUrl.trim();
    if (!name || !url) return;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const next = [...customTools, { id: String(Date.now()), name, url }];
    setCustomTools(next);
    try {
      localStorage.setItem(CUSTOM_TOOLS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage error
    }
    setNewName('');
    setNewUrl('');
  };

  const handleDeleteCustom = (id: string) => {
    const next = customTools.filter(item => item.id !== id);
    setCustomTools(next);
    try {
      localStorage.setItem(CUSTOM_TOOLS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage error
    }
  };

  const cardStyle: React.CSSProperties = {
    background: 'var(--bg-secondary)',
    border: '1px solid var(--border-color)',
    borderRadius: '0.75rem',
    padding: '1rem',
  };

  const linkCardStyle: React.CSSProperties = {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.85rem 1rem',
    borderRadius: '0.65rem',
    border: '1px solid var(--border-color)',
    background: 'var(--bg-primary)',
    color: 'var(--text-primary)',
    textDecoration: 'none',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', maxWidth: '900px', margin: '0 auto' }}>
      {/* Public & Cloud Tools */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.85rem' }}>
          <Globe size={18} color="var(--accent-primary)" />
          <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>雲端與公開網站</h2>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '0.65rem' }}>
          {PUBLIC_TOOLS.map(tool => (
            <a key={tool.url} href={tool.url} target="_blank" rel="noopener noreferrer" style={linkCardStyle}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>{tool.name}</div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '0.15rem', wordBreak: 'break-all' }}>
                  {tool.desc}
                </div>
              </div>
              <ExternalLink size={16} style={{ flexShrink: 0, color: 'var(--accent-primary)' }} />
            </a>
          ))}
        </div>
      </section>

      {/* Private NAS Tools (host stored strictly in browser localStorage) */}
      <section style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <Server size={18} color="var(--accent-primary)" />
            <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>自家 NAS 私人工具</h2>
          </div>
          <div style={{ display: 'flex', gap: '0.35rem' }}>
            <button
              type="button"
              className={`btn ${nasHosts.mode === 'lan' ? 'btn-primary' : 'btn-ghost'}`}
              style={{ padding: '0.3rem 0.7rem', fontSize: '0.8rem' }}
              onClick={() => updateNasHosts({ ...nasHosts, mode: 'lan' })}
            >
              <Wifi size={14} /> 區網
            </button>
            <button
              type="button"
              className={`btn ${nasHosts.mode === 'tailscale' ? 'btn-primary' : 'btn-ghost'}`}
              style={{ padding: '0.3rem 0.7rem', fontSize: '0.8rem' }}
              onClick={() => updateNasHosts({ ...nasHosts, mode: 'tailscale' })}
            >
              Tailscale
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.65rem', marginBottom: '0.85rem' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.76rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>
              區網主機 IP / 名稱（僅存於本機）
            </label>
            <input
              type="text"
              className="input"
              placeholder="例如 192.168.x.x"
              value={nasHosts.lanHost}
              onChange={e => updateNasHosts({ ...nasHosts, lanHost: e.target.value })}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.76rem', color: 'var(--text-secondary)', marginBottom: '0.25rem' }}>
              Tailscale 主機 IP / 網域（僅存於本機）
            </label>
            <input
              type="text"
              className="input"
              placeholder="例如 100.x.x.x"
              value={nasHosts.tailscaleHost}
              onChange={e => updateNasHosts({ ...nasHosts, tailscaleHost: e.target.value })}
            />
          </div>
        </div>

        {!activeHost ? (
          <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', padding: '0.65rem 0.8rem', borderRadius: '0.5rem', background: 'var(--bg-primary)' }}>
            請先在上方輸入「{nasHosts.mode === 'lan' ? '區網主機' : 'Tailscale 主機'}」IP（僅儲存在此裝置瀏覽器，不會上傳至公開程式碼）。
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '0.65rem' }}>
            {NAS_SERVICES.map(svc => {
              const url = `http://${activeHost}:${svc.port}/`;
              return (
                <a key={svc.port} href={url} target="_blank" rel="noopener noreferrer" style={linkCardStyle}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>{svc.name}</div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', marginTop: '0.15rem' }}>
                      {svc.desc} · :{svc.port}
                    </div>
                  </div>
                  <ExternalLink size={16} style={{ flexShrink: 0, color: 'var(--accent-primary)' }} />
                </a>
              );
            })}
          </div>
        )}
      </section>

      {/* Custom Personal Links */}
      <section style={cardStyle}>
        <h2 style={{ margin: '0 0 0.75rem', fontSize: '1.05rem', fontWeight: 700 }}>自訂常用連結</h2>
        <form onSubmit={handleAddCustom} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: customTools.length ? '0.85rem' : 0 }}>
          <input
            type="text"
            className="input"
            style={{ flex: '1 1 150px' }}
            placeholder="名稱（例：Synology Photos）"
            value={newName}
            onChange={e => setNewName(e.target.value)}
          />
          <input
            type="text"
            className="input"
            style={{ flex: '2 1 220px' }}
            placeholder="網址（https://...）"
            value={newUrl}
            onChange={e => setNewUrl(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" style={{ padding: '0.5rem 0.9rem' }}>
            <Plus size={16} /> 新增
          </button>
        </form>

        {customTools.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '0.65rem' }}>
            {customTools.map(item => (
              <div key={item.id} style={linkCardStyle}>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ flex: 1, minWidth: 0, color: 'inherit', textDecoration: 'none' }}
                >
                  <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>{item.name}</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.url}
                  </div>
                </a>
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ padding: '0.3rem', color: 'var(--text-secondary)' }}
                  onClick={() => handleDeleteCustom(item.id)}
                  title="移除"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

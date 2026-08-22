/**
 * supabaseMock.js — Drop-in mock for the Supabase JS client.
 *
 * Implements the same chained-query API that the app uses, backed entirely
 * by an in-memory store. Auth session persists across page reloads via
 * localStorage.
 *
 * ─── Mock credentials ────────────────────────────────────────────────────────
 *  staff@resolv.com    / senha123   → role: staff
 *  tecnico@resolv.com  / senha123   → role: staff
 *  joao@empresa.com    / senha123   → role: customer
 *  maria@empresa.com   / senha123   → role: customer
 *  pedro@empresa.com   / senha123   → role: customer
 * ─────────────────────────────────────────────────────────────────────────────
 */

const RAW_API_URL = process.env.REACT_APP_API_URL || 'http://localhost:5000';
const API_URL = RAW_API_URL.replace(/\/api\/?$/, '');

// ─── Auth state ───────────────────────────────────────────────────────────────
const AUTH_KEY = 'resolv_mock_session';
let _listeners = [];

function _loadSession() {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function _saveSession(session) {
  if (session) {
    localStorage.setItem(AUTH_KEY, JSON.stringify(session));
  } else {
    localStorage.removeItem(AUTH_KEY);
  }
}

function _notify(event, session) {
  _listeners.forEach(cb => { try { cb(event, session); } catch {} });
}

// ─── Query Builder ────────────────────────────────────────────────────────────
class QueryBuilder {
  constructor(table) {
    this._table   = table;
    this._filters = [];
    this._order   = null;
    this._op      = 'select';  // select | insert | update | delete
    this._payload = null;      // insert / update data
    this._single  = false;
    this._didSelect = false;
  }

  select(_fields) {
    // Called as part of a chain; keep op unless this is chained after insert/update
    if (this._op === 'insert' || this._op === 'update') {
      this._didSelect = true; // marks that .select() was chained after write
    }
    return this;
  }

  insert(data) {
    this._op      = 'insert';
    this._payload = data;
    return this;
  }

  update(data) {
    this._op      = 'update';
    this._payload = data;
    return this;
  }

  delete() {
    this._op = 'delete';
    return this;
  }

  eq(col, val) {
    this._filters.push({ type: 'eq', col, val });
    return this;
  }

  in(col, vals) {
    this._filters.push({ type: 'in', col, vals });
    return this;
  }

  gte(col, val) {
    this._filters.push({ type: 'gte', col, val });
    return this;
  }

  lte(col, val) {
    this._filters.push({ type: 'lte', col, val });
    return this;
  }

  order(col, opts = {}) {
    this._order = { col, asc: opts.ascending !== false };
    return this;
  }

  single() {
    this._single = true;
    return this._run();
  }

  // Makes the builder thenable so `await builder` works without .single()
  then(resolve, reject) {
    return Promise.resolve(this._run()).then(resolve, reject);
  }

  // ── helpers ──
  async _run() {
    try {
      const response = await fetch(`${API_URL}/api/mock/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          _table: this._table,
          _filters: this._filters,
          _order: this._order,
          _op: this._op,
          _payload: this._payload,
          _single: this._single
        })
      });
      return await response.json();
    } catch (err) {
      return { data: null, error: { message: err.message } };
    }
  }


}

// ─── Mock Supabase Client ─────────────────────────────────────────────────────
export const supabase = {
  from(table) {
    return new QueryBuilder(table);
  },

  async rpc(fnName, params) {
    const session = _loadSession();
    try {
      const response = await fetch(`${API_URL}/api/mock/rpc/${fnName}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ params, session })
      });
      return await response.json();
    } catch (err) {
      return { data: null, error: { message: err.message } };
    }
  },

  auth: {
    getSession() {
      const session = _loadSession();
      return Promise.resolve({ data: { session }, error: null });
    },

    async getUser(token) {
      const session = token ? null : _loadSession();
      const userToken = token || session?.access_token;
      if (!userToken) return { data: { user: null }, error: { message: 'Token inválido' } };

      try {
        const response = await fetch(`${API_URL}/api/mock/auth/getUser`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: userToken })
        });
        return await response.json();
      } catch (err) {
        return { data: { user: null }, error: { message: err.message } };
      }
    },

    async signInWithPassword({ email, password }) {
      try {
        const response = await fetch(`${API_URL}/api/mock/auth/signIn`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        });
        const result = await response.json();
        if (result.data?.session) {
          _saveSession(result.data.session);
          setTimeout(() => _notify('SIGNED_IN', result.data.session), 0);
        }
        return result;
      } catch (err) {
        return { data: { user: null, session: null }, error: { message: err.message } };
      }
    },

    async signUp({ email, password }) {
      try {
        const response = await fetch(`${API_URL}/api/mock/auth/signUp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        });
        const result = await response.json();
        if (result.data?.session) {
          _saveSession(result.data.session);
          setTimeout(() => _notify('SIGNED_IN', result.data.session), 0);
        }
        return result;
      } catch (err) {
        return { data: { user: null }, error: { message: err.message } };
      }
    },

    async signOut() {
      _saveSession(null);
      _notify('SIGNED_OUT', null);
      return { error: null };
    },

    onAuthStateChange(callback) {
      _listeners.push(callback);

      // Immediately fire if there is already a session
      const session = _loadSession();
      if (session) setTimeout(() => callback('SIGNED_IN', session), 0);

      return {
        data: {
          subscription: {
            unsubscribe() {
              _listeners = _listeners.filter(fn => fn !== callback);
            },
          },
        },
      };
    },
  },
};

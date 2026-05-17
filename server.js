const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');

const app = express();
app.use(cors());
app.use(express.json());

// Banco SQLite local
const db = new sqlite3.Database('./data.db', (err) => {
  if (err) console.error('Database connection error:', err.message);
  else console.log('✅ Connected to SQLite database');
});

// ============ INICIALIZAÇÃO DO BANCO ============
function initializeDatabase() {
  db.serialize(() => {
    // Tabela de Profiles
    db.run(`
      CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        username TEXT UNIQUE NOT NULL,
        avatar TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `, (err) => {
      if (err) console.error('Error creating profiles table:', err.message);
      else console.log('✅ profiles table ready');
    });

    // Tabela de Stats
    db.run(`
      CREATE TABLE IF NOT EXISTS stats (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        followers INTEGER DEFAULT 0,
        following INTEGER DEFAULT 0,
        date DATETIME DEFAULT CURRENT_TIMESTAMP,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(profile_id) REFERENCES profiles(id)
      )
    `, (err) => {
      if (err) console.error('Error creating stats table:', err.message);
      else console.log('✅ stats table ready');
    });

    // Tabela de Following Profiles
    db.run(`
      CREATE TABLE IF NOT EXISTS following_profiles (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        stat_id TEXT,
        username TEXT NOT NULL,
        name TEXT,
        avatar TEXT,
        pk_id TEXT NOT NULL,
        removed BOOLEAN DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(profile_id) REFERENCES profiles(id),
        FOREIGN KEY(stat_id) REFERENCES stats(id)
      )
    `, (err) => {
      if (err) console.error('Error creating following_profiles table:', err.message);
      else console.log('✅ following_profiles table ready');
    });
  });
}

// ============ ENDPOINTS PROFILES ============

// POST /profiles
app.post('/profiles', (req, res) => {
  const { name, username, avatar } = req.body;

  if (!name || !username) {
    return res.status(400).json({ error: 'Name and username are required' });
  }

  const id = uuidv4();

  db.run(
    `INSERT INTO profiles (id, name, username, avatar) VALUES (?, ?, ?, ?)`,
    [id, name, username, avatar || null],
    function(err) {
      if (err) {
        if (err.message.includes('UNIQUE')) {
          return res.status(409).json({ error: 'Username already exists' });
        }
        return res.status(500).json({ error: err.message });
      }
      res.status(201).json({ id, name, username, avatar });
    }
  );
});

// GET /profiles
app.get('/profiles', (req, res) => {
  const { username } = req.query;

  let query = 'SELECT * FROM profiles ORDER BY created_at DESC';
  let params = [];

  if (username) {
    query = 'SELECT * FROM profiles WHERE username = ? ORDER BY created_at DESC';
    params = [username];
  }

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows || []);
  });
});

// GET /profiles/:id
app.get('/profiles/:id', (req, res) => {
  const { id } = req.params;

  db.get('SELECT * FROM profiles WHERE id = ?', [id], (err, profile) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!profile) return res.status(404).json({ error: 'Profile not found' });

    // Buscar stats e following profiles associados
    db.all('SELECT * FROM stats WHERE profile_id = ? ORDER BY date DESC', [id], (err, stats) => {
      if (err) return res.status(500).json({ error: err.message });

      db.all('SELECT * FROM following_profiles WHERE profile_id = ? AND removed = 0 ORDER BY created_at DESC', [id], (err, followingProfiles) => {
        if (err) return res.status(500).json({ error: err.message });

        res.json({
          ...profile,
          stats: stats || [],
          followingProfiles: followingProfiles ? followingProfiles.map(p => ({ ...p, removed: !!p.removed })) : []
        });
      });
    });
  });
});

// DELETE /profiles/:id
app.delete('/profiles/:id', (req, res) => {
  const { id } = req.params;

  db.run('DELETE FROM profiles WHERE id = ?', [id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ deleted: this.changes });
  });
});

// ============ ENDPOINTS STATS ============

// POST /stats
app.post('/stats', (req, res) => {
  const { profileId, followers, following } = req.body;

  if (!profileId) {
    return res.status(400).json({ error: 'profileId is required' });
  }

  const id = uuidv4();
  const date = new Date().toISOString();

  db.run(
    `INSERT INTO stats (id, profile_id, followers, following, date) VALUES (?, ?, ?, ?, ?)`,
    [id, profileId, followers || 0, following || 0, date],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.status(201).json({ id, profileId, followers, following, date });
    }
  );
});

function getStatsByProfileId(profileId) {
  return new Promise((resolve, reject) => {
    db.all(
      'SELECT * FROM stats WHERE profile_id = ? ORDER BY date DESC',
      [profileId],
      (err, rows) => {
        if (err) reject(err);
        else resolve(rows || []);
      }
    );
  });
}

// GET /stats
app.get('/stats', async (req, res) => {
  const { profileId } = req.query;

  if (!profileId) {
    return res.status(400).json({ error: 'profileId is required' });
  }

  try {
    const stats = await getStatsByProfileId(profileId);
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /stats/latest/:profileId
app.get('/stats/latest/:profileId', (req, res) => {
  const { profileId } = req.params;

  db.get(
    'SELECT * FROM stats WHERE profile_id = ? ORDER BY date DESC LIMIT 1',
    [profileId],
    (err, row) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!row) return res.status(404).json({ error: 'No stats found' });
      res.json(row);
    }
  );
});

// UPDATE /stats/:statId
app.put('/stats/:statId', (req, res) => {
  const { statId } = req.params;
  const { followers, following } = req.body;

  if (!statId) {
    return res.status(400).json({ error: 'statId is required' });
  }

  db.run(
    `UPDATE stats SET followers = ?, following = ? WHERE id = ?`,
    [followers || 0, following || 0, statId],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ updated: this.changes });
    }
  );
});

// DELETE /stats/:profileId (delete all stats for a profile)
app.delete('/stats/:profileId', (req, res) => {
  const { profileId } = req.params;

  db.run('DELETE FROM stats WHERE profile_id = ?', [profileId], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ deleted: this.changes });
  });
});

// ============ ENDPOINTS FOLLOWING PROFILES ============

// POST /followingProfiles (single)
app.post('/followingProfiles', (req, res) => {
  const { profileId, statId, username, name, avatar, pk_id, removed } = req.body;

  if (!profileId || !username || !pk_id) {
    return res.status(400).json({ error: 'profileId, username, and pk_id are required' });
  }

  const id = uuidv4();

  db.run(
    `INSERT INTO following_profiles (id, profile_id, stat_id, username, name, avatar, pk_id, removed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, profileId, statId || null, username, name || null, avatar || null, pk_id, removed ? 1 : 0],
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.status(201).json({ id, profileId, statId, username, name, avatar, pk_id, removed });
    }
  );
});

// POST /followingProfiles/batch (múltiplos itens)
app.post('/followingProfiles/batch', (req, res) => {
  const items = req.body;

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Items must be a non-empty array' });
  }

  let inserted = 0;
  let failed = 0;
  const errors = [];

  const stmt = db.prepare(`
    INSERT INTO following_profiles 
    (id, profile_id, stat_id, username, name, avatar, pk_id, removed)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  items.forEach((item) => {
    const id = uuidv4();
    stmt.run(
      [
        id,
        item.profileId,
        item.statId || null,
        item.username,
        item.name || null,
        item.avatar || null,
        item.pk_id,
        item.removed ? 1 : 0
      ],
      function(err) {
        if (err) {
          failed++;
          errors.push({ username: item.username, error: err.message });
        } else {
          inserted++;
        }
      }
    );
  });

  stmt.finalize((err) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({
      total: items.length,
      inserted,
      failed,
      errors: failed > 0 ? errors : undefined
    });
  });
});

// GET /followingProfiles
app.get('/followingProfiles', (req, res) => {
  const { profileId } = req.query;

  if (!profileId) {
    return res.status(400).json({ error: 'profileId is required' });
  }

  db.all(
    'SELECT * FROM following_profiles WHERE profile_id = ? AND removed = 0 ORDER BY created_at DESC',
    [profileId],
    (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows ? rows.map(p => ({ ...p, removed: !!p.removed })) : []);
    }
  );
});

// GET /followingProfiles/by-stats
app.get('/followingProfiles/by-stats', async (req, res) => {
  const { profileId } = req.query;

  if (!profileId) {
    return res.status(400).json({ error: 'profileId is required' });
  }

  try {
    const stats = await getStatsByProfileId(profileId);

    if (!stats || stats.length === 0) {
      return res.json([]);
    }

    const ids = stats.map((stat) => stat.id);

    db.all(
      `SELECT * FROM following_profiles WHERE stat_id IN (${ids.map(() => '?').join(',')})`,
      ids,
      (err, rows) => {
        if (err) return res.status(500).json({ error: err.message });

        const followingProfiles = rows ? rows.map(p => ({ ...p, removed: !!p.removed })) : [];
        
        // Mapeia o array original de 'stats' adicionando os perfis correspondentes
        const statsWithProfiles = stats.map(stat => ({
          ...stat,
          followingProfiles: followingProfiles.filter(profile => profile.stat_id === stat.id)
        }));

        res.json(statsWithProfiles);
      }
    );
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /followingProfiles/:id
app.patch('/followingProfiles/:id', (req, res) => {
  const { id } = req.params;
  const { removed, statId } = req.body;

  const updates = [];
  const values = [];

  if (removed !== undefined) {
    updates.push('removed = ?');
    values.push(removed ? 1 : 0);
  }
  if (statId !== undefined) {
    updates.push('stat_id = ?');
    values.push(statId);
  }

  if (updates.length === 0) {
    return res.status(400).json({ error: 'No fields to update' });
  }

  values.push(id);

  db.run(
    `UPDATE following_profiles SET ${updates.join(', ')} WHERE id = ?`,
    values,
    function(err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ updated: this.changes });
    }
  );
});

// DELETE /followingProfiles/:profileId (delete all for a profile)
app.delete('/followingProfiles/:profileId', (req, res) => {
  const { profileId } = req.params;

  db.run('DELETE FROM following_profiles WHERE profile_id = ?', [profileId], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ deleted: this.changes });
  });
});

// ============ ADMIN ENDPOINTS ============

// GET /health
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// POST /reset (drop todas as tabelas)
app.post('/reset', (req, res) => {
  db.serialize(() => {
    db.run('DROP TABLE IF EXISTS following_profiles', (err) => {
      if (err) console.error('Error dropping following_profiles:', err);
    });
    db.run('DROP TABLE IF EXISTS stats', (err) => {
      if (err) console.error('Error dropping stats:', err);
    });
    db.run('DROP TABLE IF EXISTS profiles', (err) => {
      if (err) console.error('Error dropping profiles:', err);
    });

    // Recriar tabelas
    initializeDatabase();
    res.json({ message: 'Database reset successfully' });
  });
});

// ============ INICIAR SERVIDOR ============

const PORT = process.env.PORT || 3001;

initializeDatabase();

app.listen(PORT, () => {
  console.log(`🚀 API running on http://localhost:${PORT}`);
  console.log(`📊 Database: ./data.db`);
  console.log(`🔄 Reset database: POST http://localhost:${PORT}/reset`);
});

// Fechar banco ao desligar
process.on('SIGINT', () => {
  db.close((err) => {
    if (err) console.error('Error closing database:', err);
    else console.log('Database connection closed');
    process.exit(0);
  });
});

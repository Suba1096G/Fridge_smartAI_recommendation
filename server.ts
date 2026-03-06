import express from "express";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = new Database("inventory.db");

// Initialize Database
db.exec(`
  CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    quantity REAL DEFAULT 1,
    unit TEXT DEFAULT 'pcs',
    category TEXT,
    threshold REAL DEFAULT 1,
    added_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS recipes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    ingredients TEXT, -- JSON string
    instructions TEXT,
    category TEXT,
    is_favorite INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    meal_name TEXT,
    ingredients_used TEXT,
    cooked_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS preferences (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    diet_type TEXT DEFAULT 'Veg',
    family_size INTEGER DEFAULT 2,
    disliked_items TEXT DEFAULT ''
  );

  INSERT OR IGNORE INTO preferences (id, diet_type, family_size) VALUES (1, 'Veg', 2);
`);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // --- Inventory Endpoints ---
  app.get("/api/inventory", (req, res) => {
    const items = db.prepare("SELECT * FROM inventory ORDER BY name ASC").all();
    res.json(items);
  });

  app.post("/api/inventory", (req, res) => {
    const { items } = req.body; 
    const insert = db.prepare("INSERT INTO inventory (name, quantity, unit, category, threshold) VALUES (?, ?, ?, ?, ?)");
    const update = db.prepare("UPDATE inventory SET quantity = quantity + ? WHERE name = ?");
    
    const transaction = db.transaction((items) => {
      for (const item of items) {
        const existing = db.prepare("SELECT id FROM inventory WHERE name = ?").get(item.name);
        if (existing) {
          update.run(item.quantity || 1, item.name);
        } else {
          insert.run(item.name, item.quantity || 1, item.unit || 'pcs', item.category || 'other', item.threshold || 1);
        }
      }
    });

    transaction(items);
    res.json({ success: true });
  });

  app.patch("/api/inventory/:id", (req, res) => {
    const { threshold, quantity } = req.body;
    if (threshold !== undefined) {
      db.prepare("UPDATE inventory SET threshold = ? WHERE id = ?").run(threshold, req.params.id);
    }
    if (quantity !== undefined) {
      db.prepare("UPDATE inventory SET quantity = ? WHERE id = ?").run(quantity, req.params.id);
    }
    res.json({ success: true });
  });

  app.delete("/api/inventory/:id", (req, res) => {
    db.prepare("DELETE FROM inventory WHERE id = ?").run(req.params.id);
    res.json({ success: true });
  });

  // --- Grocery Suggestions ---
  app.get("/api/grocery-suggestions", (req, res) => {
    const items = db.prepare("SELECT * FROM inventory WHERE quantity <= threshold").all();
    res.json(items);
  });

  // --- Recipe Endpoints ---
  app.get("/api/recipes", (req, res) => {
    const recipes = db.prepare("SELECT * FROM recipes").all();
    res.json(recipes.map(r => ({ ...r, ingredients: JSON.parse(r.ingredients) })));
  });

  app.post("/api/recipes", (req, res) => {
    const { name, ingredients, instructions, category } = req.body;
    db.prepare("INSERT INTO recipes (name, ingredients, instructions, category) VALUES (?, ?, ?, ?)")
      .run(name, JSON.stringify(ingredients), instructions, category);
    res.json({ success: true });
  });

  // --- Cooking & History ---
  app.post("/api/cook", (req, res) => {
    const { meal_name, ingredients } = req.body; 
    
    const transaction = db.transaction(() => {
      for (const ing of ingredients) {
        // Try to extract numeric value from amount (e.g., "200g" -> 200)
        const numericAmount = parseFloat(ing.amount) || 0;
        
        // Use LIKE for more flexible matching
        db.prepare("UPDATE inventory SET quantity = MAX(0, quantity - ?) WHERE name LIKE ?")
          .run(numericAmount, `%${ing.name}%`);
      }
      db.prepare("INSERT INTO history (meal_name, ingredients_used) VALUES (?, ?)")
        .run(meal_name, JSON.stringify(ingredients));
    });

    try {
      transaction();
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/history", (req, res) => {
    const history = db.prepare("SELECT * FROM history ORDER BY cooked_at DESC LIMIT 20").all();
    res.json(history.map(h => ({ ...h, ingredients_used: JSON.parse(h.ingredients_used) })));
  });

  // --- Preferences ---
  app.get("/api/preferences", (req, res) => {
    const prefs = db.prepare("SELECT * FROM preferences WHERE id = 1").get();
    res.json(prefs);
  });

  app.post("/api/preferences", (req, res) => {
    const { diet_type, family_size, disliked_items } = req.body;
    db.prepare("UPDATE preferences SET diet_type = ?, family_size = ?, disliked_items = ? WHERE id = 1")
      .run(diet_type, family_size, disliked_items);
    res.json({ success: true });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();

import sequelize from '../config/database.js';

const TABLE_MIGRATIONS = [
  {
    tables: ['Users', 'users'],
    columns: [{ name: 'bio', pgType: 'VARCHAR(255)', sqliteType: 'VARCHAR(255)', defaultValue: "''" }],
  },
  {
    tables: ['Messages', 'messages'],
    columns: [
      { name: 'reactions', pgType: 'TEXT', sqliteType: 'TEXT', defaultValue: "'[]'" },
      { name: 'replyTo', pgType: 'TEXT', sqliteType: 'TEXT', defaultValue: null },
      { name: 'isDeleted', pgType: 'BOOLEAN', sqliteType: 'BOOLEAN', pgDefault: 'FALSE', sqliteDefault: '0' },
      { name: 'isEdited', pgType: 'BOOLEAN', sqliteType: 'BOOLEAN', pgDefault: 'FALSE', sqliteDefault: '0' },
      { name: 'expiresAt', pgType: 'TIMESTAMP WITH TIME ZONE', sqliteType: 'DATETIME', defaultValue: null },
    ],
  },
  {
    tables: ['Chats', 'chats'],
    columns: [
      { name: 'requesterId', pgType: 'INTEGER', sqliteType: 'INTEGER', defaultValue: null },
      { name: 'status', pgType: 'VARCHAR(20)', sqliteType: 'VARCHAR(20)', defaultValue: "'accepted'" },
      { name: 'disappearingSeconds', pgType: 'INTEGER', sqliteType: 'INTEGER', defaultValue: '0' },
      { name: 'user1ClearedAt', pgType: 'TIMESTAMP WITH TIME ZONE', sqliteType: 'DATETIME', defaultValue: null },
      { name: 'user2ClearedAt', pgType: 'TIMESTAMP WITH TIME ZONE', sqliteType: 'DATETIME', defaultValue: null },
    ],
  },
];

export const migrateDatabase = async () => {
  const summary = {
    dialect: sequelize.getDialect(),
    executed: [],
    skipped: [],
    errors: [],
  };

  try {
    const dialect = sequelize.getDialect();
    console.log(`[Migration] Running database migration for dialect: ${dialect}...`);

    if (dialect === 'postgres') {
      for (const group of TABLE_MIGRATIONS) {
        for (let i = 0; i < group.tables.length; i++) {
          const tableName = group.tables[i];
          const isLowercaseAlias = i > 0;
          for (const col of group.columns) {
            const def = col.pgDefault ?? col.defaultValue;
            const defaultSql = def !== null && def !== undefined ? ` DEFAULT ${def}` : '';
            const prefix = isLowercaseAlias ? 'ALTER TABLE IF EXISTS' : 'ALTER TABLE';
            const sql = `${prefix} "${tableName}" ADD COLUMN IF NOT EXISTS "${col.name}" ${col.pgType}${defaultSql};`;
            try {
              await sequelize.query(sql);
              if (!isLowercaseAlias) {
                summary.executed.push({ table: tableName, column: col.name });
              }
            } catch (err) {
              if (!isLowercaseAlias) {
                console.warn(`[Migration] Warning for "${tableName}" column ${col.name}:`, err.message);
                summary.errors.push({ table: tableName, column: col.name, error: err.message });
              }
            }
          }
        }
      }
    } else {
      const queryInterface = sequelize.getQueryInterface();
      for (const group of TABLE_MIGRATIONS) {
        for (const tableName of group.tables) {
          try {
            const tableDesc = await queryInterface.describeTable(tableName);
            const existingCols = Object.keys(tableDesc).map((c) => c.toLowerCase());

            for (const col of group.columns) {
              if (!existingCols.includes(col.name.toLowerCase())) {
                const def = col.sqliteDefault ?? col.defaultValue;
                const defaultClause = def !== null && def !== undefined ? ` DEFAULT ${def}` : '';
                try {
                  await sequelize.query(
                    `ALTER TABLE ${tableName} ADD COLUMN ${col.name} ${col.sqliteType}${defaultClause};`
                  );
                  console.log(`[Migration] ✓ Added column '${col.name}' to ${tableName}`);
                  summary.executed.push({ table: tableName, column: col.name });
                } catch (err) {
                  console.warn(`[Migration] Warning adding column ${col.name} to ${tableName}:`, err.message);
                  summary.errors.push({ table: tableName, column: col.name, error: err.message });
                }
              } else {
                summary.skipped.push({ table: tableName, column: col.name });
              }
            }
            break;
          } catch (err) {
            // Table doesn't exist under this casing, try next candidate
          }
        }
      }
    }

    console.log('[Migration] Database migration check complete.');
    return { success: true, summary };
  } catch (err) {
    console.error('[Migration] Migration fatal error:', err);
    return { success: false, error: err.message, summary };
  }
};

if (process.argv[1] && process.argv[1].endsWith('migrateDb.js')) {
  migrateDatabase().then((res) => {
    console.log('Result:', JSON.stringify(res, null, 2));
    process.exit(res.success ? 0 : 1);
  });
}

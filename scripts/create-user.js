require('dotenv').config();
const bcrypt = require('bcryptjs');
const { initDatabase, queryOne, execute } = require('../database');

async function main() {
  const [, , employeeId, username, fullName, password, role = 'qc_employee', section = ''] = process.argv;

  if (!employeeId || !username || !fullName || !password) {
    console.error('Usage: node scripts/create-user.js <EMPLOYEE_ID> <USERNAME> "<FULL_NAME>" <PASSWORD> [team_leader|qc_employee] [SECTION]');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('Error: Password must be at least 8 characters.');
    process.exit(1);
  }
  if (!['team_leader', 'qc_employee'].includes(role)) {
    console.error('Error: Role must be team_leader or qc_employee.');
    process.exit(1);
  }

  await initDatabase();
  const existing = await queryOne('SELECT id FROM users WHERE username = ? OR employee_id = ?', [username, employeeId]);
  if (existing) {
    console.error('Error: A user with that username or employee ID already exists.');
    process.exit(1);
  }

  const hash = bcrypt.hashSync(password, 10);
  await execute(
    `INSERT INTO users (employee_id, username, full_name, password_hash, role, section)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [employeeId.toUpperCase(), username, fullName, hash, role, section]
  );

  console.log(`User created successfully: ${username} (${role})`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

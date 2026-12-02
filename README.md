# Multi-User DTR Task Assignment & QC Dashboard

A clean, multi-user web application for assigning daily DTR tasks from **Team Leaders** to **QC Employees** using **HTML**, **CSS**, **JavaScript**, **Node.js (`server.js`)**, and an embedded **SQLite database (`database.js`)**.

## Project Structure

- `server.js` — Express server, session authentication, role-based access control, and REST APIs
- `database.js` — SQLite schema (`users`, `tasks`, `task_assignments`, `task_logs`) persisted to `data/portal.db` with automatic sample seed data
- `public/index.html` — Login view, dashboard KPIs, task table, and Team Leader / QC Employee modals
- `public/css/style.css` — Responsive enterprise blue/white/grey UI styles
- `public/js/app.js` — Frontend authentication, live pole discrepancy calculation, filtering, and workflow actions
- `package.json` — Dependencies (`express`, `express-session`, `bcryptjs`, `sql.js`)

## Setup & Run

1. Install **Node.js (v18+)** from https://nodejs.org/
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start the server:
   ```bash
   npm start
   ```
4. Open `http://localhost:3000` in your browser.

## Sample Accounts

| Role | Username | Password |
|---|---|---|
| Team Leader | `leader1` | `Leader@123` |
| Team Leader | `leader2` | `Leader@123` |
| QC Employee | `emp1` | `Employee@123` |
| QC Employee | `emp2` | `Employee@123` |
| QC Employee | `emp3` | `Employee@123` |

## Features

- **Role-Based Views**: Team Leaders see all tasks and can assign/edit/delete/verify; QC Employees only see and update tasks assigned to them.
- **QC Workflow**: Assign → In Progress → Enter Finished Date & Pole Counts → Submit for QC → Team Leader Approve (`Completed`) or Reject (with mandatory rejection reason).
- **Pole Count Verification**: Automatically computes `Difference = Dashboard Poles - Final Poles` and requires a `REASON` whenever counts differ.
- **Activity History**: Every creation, update, submission, approval, and rejection is recorded in `task_logs`.

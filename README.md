# Alam Traders

A lightweight Node.js web app for managing Alam Traders' medicine, clothing, and food departments; local-market branches; customer bills; and department profit.

## Run locally

Requires Node.js 18 or later. No third-party packages are needed.

```powershell
npm start
```

Open [http://localhost:3000](http://localhost:3000). The app creates `data/store-data.json` the first time it starts and saves orders and branch/team updates there. Keep that file backed up; it contains the app's business records.

To use a different port, set `PORT`. To store records at a different location, set `ALAM_DATA_FILE`.
This app needs a Node.js host; GitHub Pages alone cannot run its backend.

## Using the app

- **Overview** shows customer sales, net profit, orders, active outlets, and sales/profit/commission by department. The head-office figures consolidate all three departments.
- **Create an order** records a customer, department, active staffed branch, products, purchase costs, selling prices, and a commission rate. The branch team can move each order through **Needs sourcing → Purchased → Delivered**. The customer bill adds up the selling prices and quantities. Worker commission is calculated from positive gross profit and deducted internally; it is not an extra customer fee.
- **Orders & bills** lists saved transactions, tracks fulfillment, and provides a printable customer invoice.
- **Branch network** starts with a directory covering India's 28 states and 8 union territories. Add more local-market branches in any state, then assign a separate manager and worker list for each department. A team needs a manager and at least one worker before its branch can be activated for orders.

The three example outlets (Rajabazar, Kolkata; Chowk Bazaar, Bhopal; and Chandni Chowk, Delhi) are marked as demo locations and use demo team names. Replace those details with your actual branch and employee information. Other locations are planned until configured.

## Checks

```powershell
npm test
```

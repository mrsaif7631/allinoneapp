# Alam Traders

A lightweight Node.js web app for managing Alam Traders' medicine, clothing, and food departments; local-market branches; customer bills; and a local-store marketplace.

## Run locally

Requires Node.js 18 or later. No third-party packages are needed.

```powershell
npm start
```

Open [http://localhost:3000](http://localhost:3000). On first run, create Alam's superuser login from localhost. For a hosted first run, set `ALAM_SUPERUSER_NAME`, `ALAM_SUPERUSER_EMAIL`, and `ALAM_SUPERUSER_PASSWORD` as private environment secrets before starting the server. The app creates `data/store-data.json` and saves accounts, orders, and branch/team updates there. Keep that file backed up and private; it contains business and account data.

To use a different port, set `PORT`. To store records at a different location, set `ALAM_DATA_FILE`.
This app needs a Node.js host; GitHub Pages alone cannot run its backend.

## Using the app

- **Overview** shows customer sales, net profit, orders, active outlets, and sales/profit/commission by department. The head-office figures consolidate all three departments.
- **Create an order** records a customer, department, active staffed branch, products, purchase costs, selling prices, and a commission rate. The branch team can move each order through **Needs sourcing → Purchased → Delivered**. The customer bill adds up the selling prices and quantities. Worker commission is calculated from positive gross profit and deducted internally; it is not an extra customer fee.
- **Orders & bills** lists saved transactions, tracks fulfillment, and provides a printable customer invoice.
- **Local marketplace** lets customers browse approved neighborhood stores and check out as guests. A customer basket can include multiple stores; checkout creates one cash-on-delivery order per store and reserves the listed stock. Customers see the selling price only.
- **Seller accounts** are created from **List your store**. Each seller can manage products, stock, selling prices, and private product costs. New stores remain hidden until Alam approves them in **Seller applications**. Seller accounts can only see and fulfill their own marketplace orders.
- **Marketplace accounting** uses a 5% fee on each customer bill. The fee is Alam Traders' marketplace revenue and is included in department and head-office reports; seller product costs and estimated seller earnings are available only to that seller and Alam. Cash on delivery is used because no online payment provider is configured.
- **Branch network** starts with a directory covering India's 28 states and 8 union territories. Add more local-market branches in any state, then assign a separate manager and worker list for each department. A team needs a manager and at least one worker before its branch can be activated for orders.
- **Team accounts** lets Alam create department-head admin accounts. Each department admin can create and suspend worker logins for their own department. Workers can process only their department's orders; Alam can see and manage the whole business. Passwords are stored as salted scrypt hashes, and sign-in sessions use HTTP-only cookies. Sessions expire when the server restarts.

The three example outlets (Rajabazar, Kolkata; Chowk Bazaar, Bhopal; and Chandni Chowk, Delhi) are marked as demo locations and use demo team names. Replace those details with your actual branch and employee information. Other locations are planned until configured.

## Checks

```powershell
npm test
```

# Inventory Workflows

## Stock states

Track filled and empty cylinders in good/damaged states. Cylinder capacity and product category remain separate.

## Plant consignment receipt

A consignment stores challan/invoice reference, dispatch and receipt quantities, rejected/damaged quantities, discrepancy, status, and supporting document references. The exact reconciliation equation is distributor-confirmable and must not be assumed perfect.

## Truck trip

A truck is represented as a location. Each trip records:

- quantity taken
- quantity sold
- unsold filled returned
- good empty returned
- damaged empty returned
- missing/unreturned empties
- driver/user/device association

The one-to-one exchange equation and any damaged or missing handling are configurable until the distributor confirms actual operations. The API must report discrepancies rather than silently treating missing cylinders as accepted.

## Transfers

A transfer creates one atomic ledger transaction that debits source and credits destination. It must be rejected if a source balance or all relevant state changes cannot be guarded correctly.

## Corrections

No historical ledger row is edited or deleted. An adjustment creates a compensating/correction transaction with its reason and approval evidence. A reversal targets an existing accepted transaction and must preserve original audit evidence.

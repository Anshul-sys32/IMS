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

## Field dispatch and return

- An administrator creates a dispatch with an outer-godown source, a truck location, an assigned active Staff/Driver user, and one or more cylinder-type quantities.
- Dispatch creation checks all source balances and posts the entire load to the truck location as one D1 batch. Insufficient stock leaves no active dispatch and no stock movement.
- Staff can view only outer-godown balances and trips assigned to their own user ID.
- Staff submits sold/delivered quantities and the good/damaged empty cylinders physically returned. Unsold filled quantity is calculated as dispatched minus sold; it is not manually editable.
- The report is posted to the exact source outer godown recorded on the dispatch. Sold filled cylinders leave the truck balance, unsold filled cylinders return to outer stock, and returned good/damaged empties are added to the corresponding outer stock states.
- Return reports have a stable report ID. The same report can be retried safely after a lost response; a different report cannot close an already reconciled trip.
- Android persists reports in a Room/SQLite queue and retries them when connectivity returns. Pending reports are not represented as central stock until the API accepts them.

## Corrections

No historical ledger row is edited or deleted. An adjustment creates a compensating/correction transaction with its reason and approval evidence. A reversal targets an existing accepted transaction and must preserve original audit evidence.

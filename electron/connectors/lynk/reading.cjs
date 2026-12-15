/**
 * The two bounded reads a chat sentence can ask of the Lynk.id report.
 *
 * The raw dashboard payload is for a page: a year of daily points, every customer,
 * every product series. Handed to a model it was clipped by size before `products`
 * was reached, so a question about the store's catalogue came back with totals and
 * no product names at all.
 *
 * Two questions, two shapes:
 *
 *   catalog — every spreadsheet in the folder, sold or not, with its landing link
 *   sales   — the totals, recent months and the products that actually sold
 *
 * Nothing is computed here that the report did not already compute; this only picks
 * the fields a reader needs and keeps their order. A product with no order is still
 * a row in the catalogue — that is the list of digital products the store sells,
 * not just the products that happened to sell.
 */
const CATALOG = /\b(products?|produk|catalog(?:ue)?|katalog)\b/i

function catalogRows(report) {
  const catalog = Array.isArray(report?.catalog) ? report.catalog : []
  const withOrders = catalog.filter((entry) => Number(entry.orders) > 0).length
  const rows = [
    {
      catalog: {
        products: catalog.length,
        withOrders,
        noOrders: catalog.length - withOrders,
      },
    },
  ]
  for (const product of catalog) {
    const row = { name: String(product.name || '') }
    if (Number(product.orders) > 0) {
      row.orders = Number(product.orders)
      row.revenue = Number(product.revenue) || 0
    } else {
      row.orders = 0
    }
    if (product.landingUrl) row.link = String(product.landingUrl)
    rows.push(row)
  }
  return rows
}

function salesRows(report) {
  const rows = [
    {
      window: report?.window || null,
      totals: report?.totals || null,
      paid: report?.paid || null,
      buyers: report?.buyers
        ? {
            total: report.buyers.total,
            repeat: report.buyers.repeat,
            repeatRate: report.buyers.repeatRate,
          }
        : null,
    },
  ]
  for (const month of (Array.isArray(report?.months) ? report.months : []).slice(0, 8)) {
    rows.push({
      month: month.label || month.key,
      revenue: month.revenue,
      orders: month.orders,
      units: month.units,
      aov: month.aov,
    })
  }
  for (const product of (Array.isArray(report?.products) ? report.products : []).slice(0, 12)) {
    rows.push({
      product: product.name,
      orders: product.orders,
      revenue: product.revenue,
      aov: product.aov,
      lastSale: product.lastSale,
    })
  }
  return rows
}

/** The rows a chat sentence gets, chosen by whether it asks for the catalogue. */
function rowsFor(report, sentence = '') {
  if (!report) return []
  return CATALOG.test(String(sentence || '')) ? catalogRows(report) : salesRows(report)
}

module.exports = { rowsFor, catalogRows, salesRows, CATALOG }

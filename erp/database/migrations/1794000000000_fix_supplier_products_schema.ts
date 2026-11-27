import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('product_categories', (table) => {
      table.increments('id')
      table.string('name', 100).notNullable().unique()
      table.text('description').nullable()
      table.boolean('active').notNullable().defaultTo(true)
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.now())
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.now())
    })

    this.schema.alterTable('products', (table) => {
      table.integer('category_id').nullable()
      table.string('barcode', 100).nullable().unique()
      table.string('model', 100).nullable()
      table.decimal('sale_price', 12, 2).notNullable().defaultTo(0)
      table.foreign('category_id').references('id').inTable('product_categories').onDelete('RESTRICT')
    })

    this.defer(async (db) => { await db.rawQuery(`
      INSERT INTO erp.product_categories (name)
      SELECT DISTINCT BTRIM(category)
      FROM erp.products
      WHERE category IS NOT NULL AND BTRIM(category) <> ''
      ON CONFLICT (name) DO NOTHING
    `) })

    this.defer(async (db) => { await db.rawQuery(`
      UPDATE erp.products p
      SET category_id = c.id,
          sale_price = p.price
      FROM erp.product_categories c
      WHERE BTRIM(p.category) = c.name
    `) })

    this.schema.alterTable('suppliers', (table) => {
      table.string('trade_name', 150).nullable()
    })

    this.schema.createTable('supplier_products', (table) => {
      table.increments('id')
      table.integer('supplier_id').unsigned().notNullable().references('id').inTable('suppliers').onDelete('RESTRICT')
      table.integer('product_id').unsigned().notNullable().references('id').inTable('products').onDelete('RESTRICT')
      table.string('supplier_sku', 100).nullable()
      table.decimal('reference_cost', 12, 2).nullable()
      table.boolean('active').notNullable().defaultTo(true)
      table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(this.now())
      table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(this.now())
      table.unique(['supplier_id', 'product_id'], 'uq_supplier_products')
      table.unique(['id', 'product_id'], 'uq_supplier_products_id_product')
      table.index(['product_id'], 'idx_supplier_products_product')
    })

    this.schema.alterTable('purchases', (table) => {
      table.timestamp('purchase_date', { useTz: true }).nullable()
      table.timestamp('received_at', { useTz: true }).nullable()
      table.decimal('tax_amount', 12, 2).notNullable().defaultTo(0)
    })

    this.defer(async (db) => { await db.rawQuery(`
      UPDATE erp.purchases
      SET purchase_date = purchased_at,
          tax_amount = igv
    `) })

    this.schema.alterTable('purchase_details', (table) => {
      table.integer('supplier_product_id').unsigned().notNullable()
    })

    this.schema.alterTable('purchase_details', (table) => {
      table.foreign(['supplier_product_id', 'product_id'], 'fk_purchase_detail_supplier_product')
        .references(['id', 'product_id'])
        .inTable('supplier_products')
        .onDelete('RESTRICT')
    })

    this.schema.alterTable('stock_movements', (table) => {
      table.integer('quantity_change').nullable()
      table.text('reason').nullable()
    })

    this.defer(async (db) => { await db.rawQuery(`
      UPDATE erp.stock_movements
      SET quantity_change = quantity,
          reason = notes
    `) })
  }

  async down() {
    this.schema.alterTable('stock_movements', (table) => {
      table.dropColumn('quantity_change')
      table.dropColumn('reason')
    })

    this.schema.alterTable('purchase_details', (table) => {
      table.dropForeign(['supplier_product_id', 'product_id'], 'fk_purchase_detail_supplier_product')
      table.dropColumn('supplier_product_id')
    })

    this.schema.alterTable('purchases', (table) => {
      table.dropColumn('purchase_date')
      table.dropColumn('received_at')
      table.dropColumn('tax_amount')
    })

    this.schema.dropTable('supplier_products')

    this.schema.alterTable('suppliers', (table) => {
      table.dropColumn('trade_name')
    })

    this.schema.alterTable('products', (table) => {
      table.dropForeign(['category_id'])
      table.dropColumn('category_id')
      table.dropColumn('barcode')
      table.dropColumn('model')
      table.dropColumn('sale_price')
    })

    this.schema.dropTable('product_categories')
  }
}

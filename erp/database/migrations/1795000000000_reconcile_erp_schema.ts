import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Reconciles the ERP schema while refusing ambiguous data or incompatible DDL.
 * Keep this migration forward-only: its rollback is intentionally blocked.
 */
export default class extends BaseSchema {
  async up() {
    // Lucid runs deferred statements inside this migration's transaction.
    this.defer(async (db) => {
      const statements = [
        // The migration targets the erp schema explicitly. Do not silently run
        // against a database where that schema is missing.
        `DO $$ BEGIN
          IF to_regnamespace('erp') IS NULL THEN
            RAISE EXCEPTION 'No se puede reconciliar el ERP: no existe el esquema erp.';
          END IF;
          IF to_regclass('erp.products') IS NULL OR to_regclass('erp.suppliers') IS NULL
             OR to_regclass('erp.purchases') IS NULL OR to_regclass('erp.purchase_details') IS NULL
             OR to_regclass('erp.sales') IS NULL OR to_regclass('erp.stock_movements') IS NULL
             OR to_regclass('erp.product_images') IS NULL OR to_regclass('erp.payments') IS NULL THEN
            RAISE EXCEPTION 'No se puede reconciliar el ERP: falta una tabla base requerida.';
          END IF;
        END $$`,

        // 179400 must have created the physical supplier_products table.
        // Check its baseline shape before any later query references it.
        `DO $$ DECLARE rel_oid OID; suppliers_oid OID; products_oid OID;
          id_attnum SMALLINT; supplier_attnum SMALLINT; product_attnum SMALLINT; bad TEXT;
          seq_name TEXT; seq_oid OID; id_default_oid OID; BEGIN
          SELECT c.oid INTO rel_oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname='erp' AND c.relname='supplier_products' AND c.relkind='r';
          IF rel_oid IS NULL THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: falta la tabla erp.supplier_products.';
          END IF;
          SELECT c.oid INTO suppliers_oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname='erp' AND c.relname='suppliers' AND c.relkind='r';
          SELECT c.oid INTO products_oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname='erp' AND c.relname='products' AND c.relkind='r';
          SELECT string_agg(v.column_name, ', ') INTO bad
          FROM (VALUES
            ('id','integer',true),('supplier_id','integer',true),('product_id','integer',true),
            ('supplier_sku','character varying(100)',false),('reference_cost','numeric(12,2)',false),
            ('active','boolean',true),('created_at','timestamp with time zone',true),
            ('updated_at','timestamp with time zone',true)
          ) v(column_name,expected_type,expected_not_null)
          LEFT JOIN pg_attribute a ON a.attrelid=rel_oid AND a.attname=v.column_name
            AND a.attnum>0 AND NOT a.attisdropped
          WHERE a.attname IS NULL OR format_type(a.atttypid,a.atttypmod)<>v.expected_type
            OR a.attnotnull<>v.expected_not_null;
          IF bad IS NOT NULL THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: columnas ausentes o incompatibles en erp.supplier_products: %.',bad;
          END IF;
          SELECT attnum INTO id_attnum FROM pg_attribute WHERE attrelid=rel_oid AND attname='id' AND attnum>0 AND NOT attisdropped;
          SELECT attnum INTO supplier_attnum FROM pg_attribute WHERE attrelid=rel_oid AND attname='supplier_id' AND attnum>0 AND NOT attisdropped;
          SELECT attnum INTO product_attnum FROM pg_attribute WHERE attrelid=rel_oid AND attname='product_id' AND attnum>0 AND NOT attisdropped;
          seq_name := pg_get_serial_sequence('erp.supplier_products','id');
          seq_oid := to_regclass(seq_name);
          SELECT d.oid INTO id_default_oid FROM pg_attrdef d WHERE d.adrelid=rel_oid AND d.adnum=id_attnum;
          IF seq_name IS NULL OR seq_oid IS NULL OR id_default_oid IS NULL THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: supplier_products.id debe tener SERIAL y DEFAULT asociado a su secuencia.';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_class s JOIN pg_sequence q ON q.seqrelid=s.oid
              WHERE s.oid=seq_oid AND s.relkind='S'
                AND q.seqtypid=(SELECT atttypid FROM pg_attribute WHERE attrelid=rel_oid AND attnum=id_attnum)
                AND EXISTS (SELECT 1 FROM pg_depend own_dep WHERE own_dep.classid='pg_class'::regclass
                  AND own_dep.objid=s.oid AND own_dep.refclassid='pg_class'::regclass
                  AND own_dep.refobjid=rel_oid AND own_dep.refobjsubid=id_attnum AND own_dep.deptype='a')
                AND EXISTS (SELECT 1 FROM pg_depend default_dep WHERE default_dep.classid='pg_attrdef'::regclass
                  AND default_dep.objid=id_default_oid AND default_dep.refclassid='pg_class'::regclass
                  AND default_dep.refobjid=s.oid AND default_dep.deptype='n'))
             OR pg_get_expr((SELECT d.adbin FROM pg_attrdef d WHERE d.oid=id_default_oid),rel_oid)
                <> format('nextval(%L::regclass)',seq_oid::regclass::text) THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: el DEFAULT de supplier_products.id no utiliza exactamente su secuencia SERIAL asociada.';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=rel_oid AND c.contype='p'
              AND c.conkey=ARRAY[id_attnum]::smallint[] AND NOT c.condeferrable AND NOT c.condeferred) THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: supplier_products.id debe usar SERIAL y tener PRIMARY KEY exclusiva.';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid=rel_oid AND d.adnum=(
              SELECT attnum FROM pg_attribute WHERE attrelid=rel_oid AND attname='active')
              AND lower(pg_get_expr(d.adbin,d.adrelid)) IN ('true','true::boolean')) THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: supplier_products.active debe tener DEFAULT TRUE.';
          END IF;
          IF EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=rel_oid
            AND a.attname IN ('created_at','updated_at') AND a.attnum>0 AND NOT a.attisdropped
            AND NOT EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid=a.attrelid AND d.adnum=a.attnum
              AND lower(pg_get_expr(d.adbin,d.adrelid)) IN ('now()','current_timestamp','transaction_timestamp()'))) THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: created_at y updated_at deben tener DEFAULT NOW()/CURRENT_TIMESTAMP.';
          END IF;
          IF EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=rel_oid AND c.contype='f'
            AND c.conkey @> ARRAY[supplier_attnum]::smallint[] AND NOT (
              c.conkey=ARRAY[supplier_attnum]::smallint[] AND c.confrelid=suppliers_oid
              AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=suppliers_oid AND attname='id')]::smallint[]
              AND c.confdeltype='r' AND c.confupdtype='a' AND c.confmatchtype='s'
              AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred)) THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: FK supplier_products.supplier_id es incompatible.';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=rel_oid AND c.contype='f'
            AND c.conkey=ARRAY[supplier_attnum]::smallint[] AND c.confrelid=suppliers_oid
            AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=suppliers_oid AND attname='id')]::smallint[]
            AND c.confdeltype='r' AND c.confupdtype='a' AND c.confmatchtype='s'
            AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred) THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: falta la FK supplier_products.supplier_id -> suppliers.id.';
          END IF;
          IF EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=rel_oid AND c.contype='f'
            AND c.conkey @> ARRAY[product_attnum]::smallint[] AND NOT (
              c.conkey=ARRAY[product_attnum]::smallint[] AND c.confrelid=products_oid
              AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=products_oid AND attname='id')]::smallint[]
              AND c.confdeltype='r' AND c.confupdtype='a' AND c.confmatchtype='s'
              AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred)) THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: FK supplier_products.product_id es incompatible.';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=rel_oid AND c.contype='f'
            AND c.conkey=ARRAY[product_attnum]::smallint[] AND c.confrelid=products_oid
            AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=products_oid AND attname='id')]::smallint[]
            AND c.confdeltype='r' AND c.confupdtype='a' AND c.confmatchtype='s'
            AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred) THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: falta la FK supplier_products.product_id -> products.id.';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid
            JOIN pg_am am ON am.oid=ic.relam JOIN pg_constraint c ON c.conindid=i.indexrelid
            WHERE i.indexrelid=to_regclass('erp.uq_supplier_products')
              AND i.indrelid=rel_oid AND i.indisunique AND i.indislive AND i.indisvalid AND i.indisready
              AND i.indimmediate AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=2 AND i.indnatts=2
              AND am.amname='btree'
              AND c.conrelid=rel_oid AND c.conname='uq_supplier_products' AND c.contype='u'
              AND c.conkey=ARRAY[supplier_attnum,product_attnum]::smallint[]
              AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['supplier_id','product_id']::name[]
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indcollation) WITH ORDINALITY coll(collation_oid,ordinality) ON coll.ordinality=k.ordinality
                LEFT JOIN pg_collation expected_collation ON expected_collation.oid=a.attcollation
                WHERE k.ordinality<=i.indnkeyatts
                  AND coll.collation_oid IS DISTINCT FROM COALESCE(expected_collation.oid,'0'::oid))
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indclass) WITH ORDINALITY actual(opclass_oid,ordinality) ON actual.ordinality=k.ordinality
                LEFT JOIN LATERAL (
                  SELECT opc.oid FROM pg_opclass opc
                  WHERE opc.opcmethod=ic.relam AND opc.opcdefault
                    AND (opc.opcintype=a.atttypid OR EXISTS (SELECT 1 FROM pg_cast pc
                      WHERE pc.castsource=a.atttypid AND pc.casttarget=opc.opcintype AND pc.castmethod='b'))
                  ORDER BY (opc.opcintype=a.atttypid) DESC, opc.oid
                  LIMIT 1
                ) expected ON TRUE
                WHERE k.ordinality<=i.indnkeyatts AND actual.opclass_oid IS DISTINCT FROM expected.oid)
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                WHERE opt.ordinality<=i.indnkeyatts AND opt.sort_flags<>0)) THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: falta la unicidad supplier_products(supplier_id, product_id).';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid
            JOIN pg_am am ON am.oid=ic.relam JOIN pg_constraint c ON c.conindid=i.indexrelid
            WHERE i.indexrelid=to_regclass('erp.uq_supplier_products_id_product')
              AND i.indrelid=rel_oid AND i.indisunique AND i.indislive AND i.indisvalid AND i.indisready
              AND i.indimmediate AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=2 AND i.indnatts=2
              AND am.amname='btree'
              AND c.conrelid=rel_oid AND c.conname='uq_supplier_products_id_product' AND c.contype='u'
              AND c.conkey=ARRAY[id_attnum,product_attnum]::smallint[]
              AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['id','product_id']::name[]
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indcollation) WITH ORDINALITY coll(collation_oid,ordinality) ON coll.ordinality=k.ordinality
                LEFT JOIN pg_collation expected_collation ON expected_collation.oid=a.attcollation
                WHERE k.ordinality<=i.indnkeyatts
                  AND coll.collation_oid IS DISTINCT FROM COALESCE(expected_collation.oid,'0'::oid))
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indclass) WITH ORDINALITY actual(opclass_oid,ordinality) ON actual.ordinality=k.ordinality
                LEFT JOIN LATERAL (
                  SELECT opc.oid FROM pg_opclass opc
                  WHERE opc.opcmethod=ic.relam AND opc.opcdefault
                    AND (opc.opcintype=a.atttypid OR EXISTS (SELECT 1 FROM pg_cast pc
                      WHERE pc.castsource=a.atttypid AND pc.casttarget=opc.opcintype AND pc.castmethod='b'))
                  ORDER BY (opc.opcintype=a.atttypid) DESC, opc.oid
                  LIMIT 1
                ) expected ON TRUE
                WHERE k.ordinality<=i.indnkeyatts AND actual.opclass_oid IS DISTINCT FROM expected.oid)
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                WHERE opt.ordinality<=i.indnkeyatts AND opt.sort_flags<>0)) THEN
            RAISE EXCEPTION 'Estado físico incompatible con 179400: falta la unicidad supplier_products(id, product_id).';
          END IF;
        END $$`,

        // If canonical columns already exist, their physical type must match.
        `DO $$ DECLARE bad TEXT; BEGIN
          SELECT string_agg(format('%I.%I tiene tipo %s, se esperaba %s', table_name, column_name,
             format_type(a.atttypid,a.atttypmod), expected), '; ')
          INTO bad
          FROM (VALUES
            ('products','category_id','integer'),('products','barcode','character varying(100)'),
            ('products','model','character varying(100)'),('products','sale_price','numeric(12,2)'),
            ('products','description','text'),('products','brand','character varying(100)'),
            ('products','unit','character varying(30)'),('products','minimum_stock','integer'),
            ('suppliers','trade_name','character varying(150)'),
            ('supplier_products','supplier_id','integer'),('supplier_products','product_id','integer'),
            ('sales','tax_amount','numeric(12,2)'),
            ('sales','discount_amount','numeric(12,2)'),
            ('purchases','received_at','timestamp with time zone'),('purchases','tax_amount','numeric(12,2)'),
            ('purchase_details','supplier_product_id','integer'),('stock_movements','quantity_change','integer'),
            ('stock_movements','reason','text'),
            ('payments','amount_received','numeric(12,2)'),('payments','reference_number','character varying(100)'),
            ('payments','received_amount','numeric(12,2)'),('payments','reference','character varying(100)'),
            ('sales','igv','numeric(12,2)'),('purchases','igv','numeric(12,2)'),
            ('product_images','image_path','character varying(500)'),
            ('supplier_products','supplier_sku','character varying(100)'),('supplier_products','reference_cost','numeric(12,2)'),
            ('supplier_products','active','boolean'),('supplier_products','created_at','timestamp with time zone'),
            ('supplier_products','updated_at','timestamp with time zone')
          ) AS expected_cols(table_name,column_name,expected)
          JOIN pg_attribute a ON a.attrelid = to_regclass('erp.'||quote_ident(table_name))
            AND a.attname=column_name AND a.attnum>0 AND NOT a.attisdropped
          WHERE format_type(a.atttypid,a.atttypmod) <> expected;
          IF bad IS NOT NULL THEN RAISE EXCEPTION 'Tipos incompatibles: %', bad; END IF;
        END $$`,

        // Create / validate category table, and refuse normalized collisions
        // before assigning product.category_id.
        `DO $$ DECLARE bad TEXT; BEGIN
          IF to_regclass('erp.product_categories') IS NULL THEN
            CREATE TABLE erp.product_categories (
              id SERIAL PRIMARY KEY, name VARCHAR(100) NOT NULL UNIQUE, description TEXT,
              active BOOLEAN NOT NULL DEFAULT TRUE,
              created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
          END IF;
          SELECT string_agg(v.column_name, ', ') INTO bad
          FROM (VALUES
            ('id','integer',true),('name','character varying(100)',true),('description','text',false),
            ('active','boolean',true),('created_at','timestamp with time zone',true),('updated_at','timestamp with time zone',true)
          ) v(column_name, expected_type, expected_not_null)
          LEFT JOIN pg_attribute a ON a.attrelid='erp.product_categories'::regclass
            AND a.attname=v.column_name AND a.attnum>0 AND NOT a.attisdropped
          WHERE a.attname IS NULL OR format_type(a.atttypid,a.atttypmod)<>v.expected_type
            OR a.attnotnull<>v.expected_not_null;
          IF bad IS NOT NULL THEN RAISE EXCEPTION 'erp.product_categories tiene columnas incompatibles o ausentes: %.',bad; END IF;
          IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='erp.product_categories'::regclass
            AND attnum>0 AND NOT attisdropped
            AND attname NOT IN ('id','name','description','active','created_at','updated_at')) THEN
            RAISE EXCEPTION 'erp.product_categories contiene columnas adicionales no contempladas; revise el esquema antes de continuar.';
          END IF;
          IF pg_get_serial_sequence('erp.product_categories','id') IS NULL THEN
            RAISE EXCEPTION 'erp.product_categories.id no tiene secuencia SERIAL asociada.';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum
            WHERE d.adrelid='erp.product_categories'::regclass AND a.attname='id'
              AND pg_get_expr(d.adbin,d.adrelid) LIKE 'nextval(%') THEN
            RAISE EXCEPTION 'erp.product_categories.id debe usar el DEFAULT nextval de su secuencia SERIAL.';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='erp.product_categories'::regclass
            AND c.contype='p' AND NOT c.condeferrable AND NOT c.condeferred AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute
              WHERE attrelid='erp.product_categories'::regclass AND attname='id')]::smallint[]) THEN
            RAISE EXCEPTION 'erp.product_categories no tiene PRIMARY KEY exclusivamente sobre id.';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum
            WHERE d.adrelid='erp.product_categories'::regclass AND a.attname='active'
              AND lower(pg_get_expr(d.adbin,d.adrelid)) IN ('true','true::boolean')) THEN
            RAISE EXCEPTION 'erp.product_categories.active debe tener DEFAULT TRUE.';
          END IF;
          IF EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid='erp.product_categories'::regclass
            AND a.attname IN ('created_at','updated_at') AND a.attnum>0 AND NOT a.attisdropped
            AND NOT EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid=a.attrelid AND d.adnum=a.attnum
              AND lower(pg_get_expr(d.adbin,d.adrelid)) IN ('now()','current_timestamp','transaction_timestamp()'))) THEN
            RAISE EXCEPTION 'erp.product_categories.created_at y updated_at deben tener DEFAULT NOW()/CURRENT_TIMESTAMP.';
          END IF;
        END $$`,
        `DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='product_images' AND column_name IN ('image_path','image_url'))
            THEN RAISE EXCEPTION 'product_images no contiene image_path ni image_url; no hay una fuente segura para conservar las imágenes.'; END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='sales' AND column_name IN ('sold_at','sale_date'))
            THEN RAISE EXCEPTION 'sales no contiene sold_at ni sale_date.'; END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='purchases' AND column_name IN ('purchased_at','purchase_date'))
            THEN RAISE EXCEPTION 'purchases no contiene purchased_at ni purchase_date.'; END IF;
          IF EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid='erp.product_images'::regclass
            AND a.attname='image_url' AND a.attnum>0 AND NOT a.attisdropped
            AND format_type(a.atttypid,a.atttypmod) NOT IN ('character varying(500)','text')) THEN
            RAISE EXCEPTION 'product_images.image_url debe ser VARCHAR(500) o TEXT.';
          END IF;
        END $$`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM erp.product_categories
            GROUP BY lower(btrim(name)) HAVING count(*)>1) THEN
            RAISE EXCEPTION 'Categorías ambiguas: existen nombres que colisionan al ignorar mayúsculas y espacios.';
          END IF;
          IF EXISTS (SELECT 1 FROM erp.products WHERE category IS NOT NULL AND btrim(category)<>''
            GROUP BY lower(btrim(category)) HAVING count(DISTINCT left(btrim(category),100))>1) THEN
            RAISE EXCEPTION 'Productos con categorías ambiguas tras normalizar mayúsculas y espacios.';
          END IF;
          IF EXISTS (SELECT 1 FROM erp.products p JOIN erp.product_categories c
            ON lower(btrim(p.category))=lower(btrim(c.name))
            GROUP BY p.id HAVING count(c.id)>1) THEN
            RAISE EXCEPTION 'Una categoría de producto coincide con varias categorías existentes.';
          END IF;
          IF EXISTS (SELECT 1 FROM erp.products p LEFT JOIN erp.product_categories c ON c.id=p.category_id
            WHERE p.category_id IS NOT NULL AND c.id IS NULL)
            THEN RAISE EXCEPTION 'products.category_id contiene referencias huérfanas.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.products p JOIN erp.product_categories c ON c.id=p.category_id
            WHERE p.category_id IS NOT NULL AND p.category IS NOT NULL AND btrim(p.category)<>''
              AND lower(btrim(p.category))<>lower(btrim(c.name)))
            THEN RAISE EXCEPTION 'products.category_id contradice products.category; revise manualmente antes del backfill.'; END IF;
        END $$`,
        // Preflight ambiguous data and incompatible existing constraints before
        // any category, fiscal, image, stock, or association backfill runs.
        `DO $$ DECLARE has_conflict BOOLEAN; typ OID; typ2 OID; BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='sales' AND column_name='igv')
             AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='sales' AND column_name='tax_amount') THEN
            EXECUTE 'SELECT EXISTS (SELECT 1 FROM erp.sales WHERE tax_amount IS NOT NULL AND igv IS NOT NULL AND tax_amount IS DISTINCT FROM igv)'
              INTO has_conflict;
            IF has_conflict THEN RAISE EXCEPTION 'sales.igv y tax_amount discrepan; no se sobrescriben importes fiscales.'; END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='payments' AND column_name='received_amount')
             AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='payments' AND column_name='amount_received') THEN
            EXECUTE 'SELECT EXISTS (SELECT 1 FROM erp.payments WHERE received_amount IS NOT NULL AND amount_received IS NOT NULL AND received_amount IS DISTINCT FROM amount_received)'
              INTO has_conflict;
            IF has_conflict THEN RAISE EXCEPTION 'payments.received_amount y amount_received discrepan.'; END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='payments' AND column_name='reference')
             AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='payments' AND column_name='reference_number') THEN
            EXECUTE 'SELECT EXISTS (SELECT 1 FROM erp.payments WHERE reference IS NOT NULL AND reference_number IS NOT NULL AND reference IS DISTINCT FROM reference_number)'
              INTO has_conflict;
            IF has_conflict THEN RAISE EXCEPTION 'payments.reference y reference_number discrepan.'; END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='purchases' AND column_name='tax_amount')
             AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='purchases' AND column_name='igv') THEN
            EXECUTE 'SELECT EXISTS (SELECT 1 FROM erp.purchases WHERE tax_amount IS NOT NULL AND igv IS NOT NULL AND tax_amount IS DISTINCT FROM igv)'
              INTO has_conflict;
            IF has_conflict THEN RAISE EXCEPTION 'purchases.igv y tax_amount discrepan; no se sobrescriben importes fiscales.'; END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='sales' AND column_name='sold_at') THEN
            SELECT atttypid INTO typ FROM pg_attribute WHERE attrelid='erp.sales'::regclass AND attname='sold_at' AND attnum>0 AND NOT attisdropped;
            IF typ<>'timestamp with time zone'::regtype AND typ<>'timestamp without time zone'::regtype
              THEN RAISE EXCEPTION 'sales.sold_at tiene tipo incompatible: %.',format_type(typ,NULL); END IF;
            IF typ='timestamp without time zone'::regtype AND EXISTS (SELECT 1 FROM erp.sales WHERE sold_at IS NOT NULL)
              THEN RAISE EXCEPTION 'sales.sold_at tiene datos sin zona horaria; confirme la zona semántica antes de migrar.'; END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='sales' AND column_name='sale_date') THEN
            SELECT atttypid INTO typ FROM pg_attribute WHERE attrelid='erp.sales'::regclass AND attname='sale_date' AND attnum>0 AND NOT attisdropped;
            IF typ<>'timestamp with time zone'::regtype AND typ<>'timestamp without time zone'::regtype
              THEN RAISE EXCEPTION 'sales.sale_date tiene tipo incompatible: %.',format_type(typ,NULL); END IF;
            IF typ='timestamp without time zone'::regtype AND EXISTS (SELECT 1 FROM erp.sales WHERE sale_date IS NOT NULL)
              THEN RAISE EXCEPTION 'sales.sale_date tiene datos sin zona horaria; confirme la zona semántica antes de migrar.'; END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='sales' AND column_name='sold_at')
             AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='sales' AND column_name='sale_date') THEN
            SELECT atttypid INTO typ FROM pg_attribute WHERE attrelid='erp.sales'::regclass AND attname='sold_at' AND attnum>0 AND NOT attisdropped;
            SELECT atttypid INTO typ2 FROM pg_attribute WHERE attrelid='erp.sales'::regclass AND attname='sale_date' AND attnum>0 AND NOT attisdropped;
            IF typ='timestamp with time zone'::regtype AND typ2='timestamp with time zone'::regtype THEN
              EXECUTE 'SELECT EXISTS (SELECT 1 FROM erp.sales WHERE sold_at IS NOT NULL AND sale_date IS NOT NULL AND sold_at IS DISTINCT FROM sale_date)' INTO has_conflict;
              IF has_conflict THEN RAISE EXCEPTION 'sales.sold_at y sale_date contienen fechas contradictorias.'; END IF;
            ELSIF typ<>typ2 AND EXISTS (SELECT 1 FROM erp.sales WHERE sold_at IS NOT NULL OR sale_date IS NOT NULL) THEN
              RAISE EXCEPTION 'sales.sold_at y sale_date usan tipos de zona distintos con datos; revise manualmente.';
            END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='purchases' AND column_name='purchased_at') THEN
            SELECT atttypid INTO typ FROM pg_attribute WHERE attrelid='erp.purchases'::regclass AND attname='purchased_at' AND attnum>0 AND NOT attisdropped;
            IF typ<>'timestamp with time zone'::regtype AND typ<>'timestamp without time zone'::regtype
              THEN RAISE EXCEPTION 'purchases.purchased_at tiene tipo incompatible: %.',format_type(typ,NULL); END IF;
            EXECUTE 'SELECT EXISTS (SELECT 1 FROM erp.purchases WHERE purchased_at IS NOT NULL)' INTO has_conflict;
            IF typ='timestamp without time zone'::regtype AND has_conflict
              THEN RAISE EXCEPTION 'purchases.purchased_at tiene datos sin zona horaria junto a purchase_date; confirme la zona semántica.'; END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='purchases' AND column_name='purchase_date') THEN
            SELECT atttypid INTO typ FROM pg_attribute WHERE attrelid='erp.purchases'::regclass AND attname='purchase_date' AND attnum>0 AND NOT attisdropped;
            IF typ<>'timestamp with time zone'::regtype AND typ<>'timestamp without time zone'::regtype
              THEN RAISE EXCEPTION 'purchases.purchase_date tiene tipo incompatible: %.',format_type(typ,NULL); END IF;
            IF typ='timestamp without time zone'::regtype AND EXISTS (SELECT 1 FROM erp.purchases WHERE purchase_date IS NOT NULL)
              THEN RAISE EXCEPTION 'purchases.purchase_date tiene datos sin zona horaria; confirme la zona semántica antes de migrar.'; END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='purchases' AND column_name='purchased_at')
             AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='purchases' AND column_name='purchase_date') THEN
            SELECT atttypid INTO typ FROM pg_attribute WHERE attrelid='erp.purchases'::regclass AND attname='purchased_at' AND attnum>0 AND NOT attisdropped;
            SELECT atttypid INTO typ2 FROM pg_attribute WHERE attrelid='erp.purchases'::regclass AND attname='purchase_date' AND attnum>0 AND NOT attisdropped;
            IF typ='timestamp with time zone'::regtype AND typ2='timestamp with time zone'::regtype THEN
              EXECUTE 'SELECT EXISTS (SELECT 1 FROM erp.purchases WHERE purchased_at IS NOT NULL AND purchase_date IS NOT NULL AND purchased_at IS DISTINCT FROM purchase_date)' INTO has_conflict;
              IF has_conflict THEN RAISE EXCEPTION 'purchases.purchased_at y purchase_date contienen fechas contradictorias.'; END IF;
            ELSIF typ<>typ2 AND EXISTS (SELECT 1 FROM erp.purchases WHERE purchased_at IS NOT NULL OR purchase_date IS NOT NULL) THEN
              RAISE EXCEPTION 'purchases.purchased_at y purchase_date usan tipos de zona distintos con datos; revise manualmente.';
            END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM erp.stock_movements WHERE upper(movement_type)='AJUSTE')
            THEN RAISE EXCEPTION 'Hay movimientos AJUSTE: el esquema no demuestra snapshots confiables. Revise manualmente la secuencia por producto y el stock actual antes de migrarlos.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.stock_movements WHERE movement_type IS NULL
            OR upper(movement_type) NOT IN ('ENTRADA','SALIDA','AJUSTE'))
            THEN RAISE EXCEPTION 'stock_movements contiene movement_type desconocido o nulo.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.products WHERE barcode IS NOT NULL GROUP BY barcode HAVING count(*)>1)
            THEN RAISE EXCEPTION 'products contiene códigos de barras duplicados.'; END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='product_images' AND column_name='image_path')
             AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='product_images' AND column_name='image_url') THEN
            EXECUTE 'SELECT EXISTS (SELECT 1 FROM erp.product_images WHERE image_url IS NOT NULL AND image_path IS NOT NULL AND image_url<>image_path)'
              INTO has_conflict;
            IF has_conflict THEN RAISE EXCEPTION 'product_images.image_url e image_path discrepan; revise los registros antes de continuar.'; END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='product_images' AND column_name='image_url') THEN
            IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='product_images' AND column_name='image_path') THEN
              EXECUTE 'SELECT EXISTS (SELECT 1 FROM erp.product_images WHERE image_url IS NULL AND image_path IS NULL)' INTO has_conflict;
            ELSE
              EXECUTE 'SELECT EXISTS (SELECT 1 FROM erp.product_images WHERE image_url IS NULL)' INTO has_conflict;
            END IF;
            IF has_conflict THEN RAISE EXCEPTION 'product_images contiene filas sin image_url ni image_path.'; END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM erp.supplier_products GROUP BY supplier_id,product_id HAVING count(*)>1)
            THEN RAISE EXCEPTION 'supplier_products contiene asociaciones duplicadas.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.supplier_products sp LEFT JOIN erp.suppliers s ON s.id=sp.supplier_id
            LEFT JOIN erp.products p ON p.id=sp.product_id WHERE s.id IS NULL OR p.id IS NULL)
            THEN RAISE EXCEPTION 'supplier_products contiene referencias huérfanas a proveedores o productos.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.purchase_details pd LEFT JOIN erp.purchases pu ON pu.id=pd.purchase_id
            LEFT JOIN erp.products p ON p.id=pd.product_id WHERE pu.id IS NULL OR p.id IS NULL)
            THEN RAISE EXCEPTION 'purchase_details contiene referencias huérfanas a compras o productos.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.purchase_details pd JOIN erp.purchases pu ON pu.id=pd.purchase_id
            LEFT JOIN erp.supplier_products sp ON sp.supplier_id=pu.supplier_id AND sp.product_id=pd.product_id
            WHERE sp.id IS NULL GROUP BY pu.supplier_id,pd.product_id
            HAVING count(DISTINCT pd.unit_cost)>1 OR
              (count(DISTINCT pd.unit_cost)>0 AND count(*) FILTER (WHERE pd.unit_cost IS NULL)>0))
            THEN RAISE EXCEPTION 'Costos de compra incompatibles para proveedor/producto; revise reference_cost antes del backfill.'; END IF;
        END $$`,
        `DO $$ DECLARE category_oid REGCLASS; named_idx REGCLASS; alternative_idx REGCLASS;
          has_usable BOOLEAN; BEGIN
          category_oid := to_regclass('erp.product_categories');
          named_idx := to_regclass('erp.product_categories_name_key');
          alternative_idx := to_regclass('erp.uq_product_categories_name');
          IF named_idx IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
            WHERE i.indexrelid=named_idx AND i.indrelid=category_oid
              AND i.indisunique AND i.indislive AND i.indisvalid AND i.indisready AND i.indimmediate AND am.amname='btree'
              AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['name']::name[]
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indcollation) WITH ORDINALITY coll(collation_oid,ordinality) ON coll.ordinality=k.ordinality
                LEFT JOIN pg_collation expected_collation ON expected_collation.oid=a.attcollation
                WHERE k.ordinality<=i.indnkeyatts
                  AND coll.collation_oid IS DISTINCT FROM COALESCE(expected_collation.oid,'0'::oid))
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indclass) WITH ORDINALITY actual(opclass_oid,ordinality) ON actual.ordinality=k.ordinality
                LEFT JOIN LATERAL (
                  SELECT opc.oid FROM pg_opclass opc
                  WHERE opc.opcmethod=ic.relam AND opc.opcdefault
                    AND (opc.opcintype=a.atttypid OR EXISTS (SELECT 1 FROM pg_cast pc
                      WHERE pc.castsource=a.atttypid AND pc.casttarget=opc.opcintype AND pc.castmethod='b'))
                  ORDER BY (opc.opcintype=a.atttypid) DESC, opc.oid
                  LIMIT 1
                ) expected ON TRUE
                WHERE k.ordinality<=i.indnkeyatts AND actual.opclass_oid IS DISTINCT FROM expected.oid)
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                WHERE opt.ordinality<=i.indnkeyatts AND opt.sort_flags<>0))
            THEN RAISE EXCEPTION 'El índice product_categories_name_key existe con una definición incompatible.';
          END IF;
          IF alternative_idx IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
            WHERE i.indexrelid=alternative_idx AND i.indrelid=category_oid
              AND i.indisunique AND i.indislive AND i.indisvalid AND i.indisready AND i.indimmediate AND am.amname='btree'
              AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['name']::name[]
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indcollation) WITH ORDINALITY coll(collation_oid,ordinality) ON coll.ordinality=k.ordinality
                LEFT JOIN pg_collation expected_collation ON expected_collation.oid=a.attcollation
                WHERE k.ordinality<=i.indnkeyatts
                  AND coll.collation_oid IS DISTINCT FROM COALESCE(expected_collation.oid,'0'::oid))
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indclass) WITH ORDINALITY actual(opclass_oid,ordinality) ON actual.ordinality=k.ordinality
                LEFT JOIN LATERAL (
                  SELECT opc.oid FROM pg_opclass opc
                  WHERE opc.opcmethod=ic.relam AND opc.opcdefault
                    AND (opc.opcintype=a.atttypid OR EXISTS (SELECT 1 FROM pg_cast pc
                      WHERE pc.castsource=a.atttypid AND pc.casttarget=opc.opcintype AND pc.castmethod='b'))
                  ORDER BY (opc.opcintype=a.atttypid) DESC, opc.oid
                  LIMIT 1
                ) expected ON TRUE
                WHERE k.ordinality<=i.indnkeyatts AND actual.opclass_oid IS DISTINCT FROM expected.oid)
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                WHERE opt.ordinality<=i.indnkeyatts AND opt.sort_flags<>0))
            THEN RAISE EXCEPTION 'El índice alternativo uq_product_categories_name existe con una definición incompatible.';
          END IF;
          IF EXISTS (SELECT 1 FROM erp.product_categories GROUP BY name HAVING count(*)>1) THEN
            RAISE EXCEPTION 'No se puede crear la unicidad de product_categories.name: existen nombres duplicados.';
          END IF;
          SELECT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
            WHERE i.indrelid=category_oid AND i.indisunique AND i.indislive AND i.indisvalid AND i.indisready AND i.indimmediate
              AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1 AND am.amname='btree'
              AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid=i.indexrelid
                AND c.contype='u' AND (c.condeferrable OR c.condeferred))
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['name']::name[]
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indcollation) WITH ORDINALITY coll(collation_oid,ordinality) ON coll.ordinality=k.ordinality
                LEFT JOIN pg_collation expected_collation ON expected_collation.oid=a.attcollation
                WHERE k.ordinality<=i.indnkeyatts
                  AND coll.collation_oid IS DISTINCT FROM COALESCE(expected_collation.oid,'0'::oid))
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indclass) WITH ORDINALITY actual(opclass_oid,ordinality) ON actual.ordinality=k.ordinality
                LEFT JOIN LATERAL (
                  SELECT opc.oid FROM pg_opclass opc
                  WHERE opc.opcmethod=ic.relam AND opc.opcdefault
                    AND (opc.opcintype=a.atttypid OR EXISTS (SELECT 1 FROM pg_cast pc
                      WHERE pc.castsource=a.atttypid AND pc.casttarget=opc.opcintype AND pc.castmethod='b'))
                  ORDER BY (opc.opcintype=a.atttypid) DESC, opc.oid
                  LIMIT 1
                ) expected ON TRUE
                WHERE k.ordinality<=i.indnkeyatts AND actual.opclass_oid IS DISTINCT FROM expected.oid)
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                WHERE opt.ordinality<=i.indnkeyatts AND opt.sort_flags<>0))
            INTO has_usable;
          IF NOT has_usable THEN CREATE UNIQUE INDEX uq_product_categories_name ON erp.product_categories(name); END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
            WHERE i.indrelid=category_oid AND i.indisunique AND i.indislive AND i.indisvalid AND i.indisready AND i.indimmediate
              AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1 AND am.amname='btree'
              AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid=i.indexrelid
                AND c.contype='u' AND (c.condeferrable OR c.condeferred))
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['name']::name[]
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indcollation) WITH ORDINALITY coll(collation_oid,ordinality) ON coll.ordinality=k.ordinality
                LEFT JOIN pg_collation expected_collation ON expected_collation.oid=a.attcollation
                WHERE k.ordinality<=i.indnkeyatts
                  AND coll.collation_oid IS DISTINCT FROM COALESCE(expected_collation.oid,'0'::oid))
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                JOIN unnest(i.indclass) WITH ORDINALITY actual(opclass_oid,ordinality) ON actual.ordinality=k.ordinality
                LEFT JOIN LATERAL (
                  SELECT opc.oid FROM pg_opclass opc
                  WHERE opc.opcmethod=ic.relam AND opc.opcdefault
                    AND (opc.opcintype=a.atttypid OR EXISTS (SELECT 1 FROM pg_cast pc
                      WHERE pc.castsource=a.atttypid AND pc.casttarget=opc.opcintype AND pc.castmethod='b'))
                  ORDER BY (opc.opcintype=a.atttypid) DESC, opc.oid
                  LIMIT 1
                ) expected ON TRUE
                WHERE k.ordinality<=i.indnkeyatts AND actual.opclass_oid IS DISTINCT FROM expected.oid)
              AND NOT EXISTS (SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                WHERE opt.ordinality<=i.indnkeyatts AND opt.sort_flags<>0)) THEN
            RAISE EXCEPTION 'No se pudo validar un índice UNIQUE B-tree, válido y listo sobre product_categories.name.';
          END IF;
        END $$`,
        `ALTER TABLE erp.products ADD COLUMN IF NOT EXISTS category_id INTEGER`,
        `ALTER TABLE erp.products ADD COLUMN IF NOT EXISTS barcode VARCHAR(100)`,
        `ALTER TABLE erp.products ADD COLUMN IF NOT EXISTS model VARCHAR(100)`,
        `ALTER TABLE erp.products ADD COLUMN IF NOT EXISTS sale_price NUMERIC(12,2)`,
        `ALTER TABLE erp.products ADD COLUMN IF NOT EXISTS description TEXT`,
        `ALTER TABLE erp.products ADD COLUMN IF NOT EXISTS brand VARCHAR(100)`,
        `ALTER TABLE erp.products ADD COLUMN IF NOT EXISTS unit VARCHAR(30) NOT NULL DEFAULT 'unidad'`,
        `ALTER TABLE erp.products ADD COLUMN IF NOT EXISTS minimum_stock INTEGER NOT NULL DEFAULT 0`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM erp.products WHERE unit IS NULL OR minimum_stock IS NULL)
            THEN RAISE EXCEPTION 'products contiene unit o minimum_stock nulos; deben reconciliarse antes de endurecer NOT NULL.'; END IF;
        END $$`,
        `INSERT INTO erp.product_categories(name)
          SELECT DISTINCT left(btrim(p.category),100) FROM erp.products p
          WHERE p.category IS NOT NULL AND btrim(p.category)<>''
            AND NOT EXISTS (SELECT 1 FROM erp.product_categories c
              WHERE lower(btrim(c.name))=lower(btrim(p.category)))`,
        `UPDATE erp.products p SET category_id=(SELECT c.id FROM erp.product_categories c
          WHERE lower(btrim(c.name))=lower(btrim(p.category)))
          WHERE p.category_id IS NULL AND p.category IS NOT NULL AND btrim(p.category)<>''`,
        `UPDATE erp.products SET sale_price=COALESCE(sale_price,price,0) WHERE sale_price IS NULL`,
        `ALTER TABLE erp.products ALTER COLUMN sale_price SET DEFAULT 0, ALTER COLUMN sale_price SET NOT NULL`,
        `ALTER TABLE erp.products ALTER COLUMN unit SET DEFAULT 'unidad', ALTER COLUMN unit SET NOT NULL,
          ALTER COLUMN minimum_stock SET DEFAULT 0, ALTER COLUMN minimum_stock SET NOT NULL`,

        // These validation blocks compare actual key columns/targets/actions,
        // rather than trusting a matching constraint or index name.
        `DO $$ DECLARE ok BOOLEAN; BEGIN
          SELECT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='erp.products'::regclass
            AND c.contype='f' AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute
              WHERE attrelid='erp.products'::regclass AND attname='category_id')]::smallint[]
            AND c.confrelid='erp.product_categories'::regclass
            AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute
              WHERE attrelid='erp.product_categories'::regclass AND attname='id')]::smallint[]
            AND c.confdeltype='r' AND c.confupdtype='a' AND c.confmatchtype='s' AND c.convalidated
            AND NOT c.condeferrable AND NOT c.condeferred) INTO ok;
          IF NOT ok THEN
            IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='erp.products'::regclass
              AND contype='f' AND conkey @> ARRAY[(SELECT attnum FROM pg_attribute
                WHERE attrelid='erp.products'::regclass AND attname='category_id')]::smallint[]) THEN
              RAISE EXCEPTION 'Existe una FK incompatible sobre products.category_id.';
            END IF;
            ALTER TABLE erp.products ADD CONSTRAINT fk_products_category FOREIGN KEY(category_id)
              REFERENCES erp.product_categories(id) ON DELETE RESTRICT;
          END IF;
        END $$`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='erp.products'::regclass AND c.contype='f'
            AND c.conkey @> ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='erp.products'::regclass AND attname='category_id')]::smallint[]
            AND NOT (c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='erp.products'::regclass AND attname='category_id')]::smallint[]
              AND c.confrelid='erp.product_categories'::regclass
              AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='erp.product_categories'::regclass AND attname='id')]::smallint[]
              AND c.confdeltype='r' AND c.confupdtype='a' AND c.confmatchtype='s' AND c.convalidated
              AND NOT c.condeferrable AND NOT c.condeferred))
            THEN RAISE EXCEPTION 'FK existente sobre products.category_id tiene columnas, acciones o diferibilidad incompatibles.'; END IF;
          IF EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='erp.supplier_products'::regclass AND c.contype='f'
            AND c.conkey @> ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='erp.supplier_products'::regclass AND attname='supplier_id')]::smallint[]
            AND NOT (c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='erp.supplier_products'::regclass AND attname='supplier_id')]::smallint[]
              AND c.confrelid='erp.suppliers'::regclass
              AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='erp.suppliers'::regclass AND attname='id')]::smallint[]
              AND c.confdeltype='r' AND c.confupdtype='a' AND c.confmatchtype='s' AND c.convalidated
              AND NOT c.condeferrable AND NOT c.condeferred))
            THEN RAISE EXCEPTION 'FK existente sobre supplier_products.supplier_id es incompatible.'; END IF;
          IF EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='erp.supplier_products'::regclass AND c.contype='f'
            AND c.conkey @> ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='erp.supplier_products'::regclass AND attname='product_id')]::smallint[]
            AND NOT (c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='erp.supplier_products'::regclass AND attname='product_id')]::smallint[]
              AND c.confrelid='erp.products'::regclass
              AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='erp.products'::regclass AND attname='id')]::smallint[]
              AND c.confdeltype='r' AND c.confupdtype='a' AND c.confmatchtype='s' AND c.convalidated
              AND NOT c.condeferrable AND NOT c.condeferred))
            THEN RAISE EXCEPTION 'FK existente sobre supplier_products.product_id es incompatible.'; END IF;
          IF EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='erp.purchase_details'::regclass AND c.contype='f'
            AND c.conkey @> ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='erp.purchase_details'::regclass AND attname='supplier_product_id')]::smallint[]
            AND NOT (c.conkey=ARRAY[
              (SELECT attnum FROM pg_attribute WHERE attrelid='erp.purchase_details'::regclass AND attname='supplier_product_id'),
              (SELECT attnum FROM pg_attribute WHERE attrelid='erp.purchase_details'::regclass AND attname='product_id')
            ]::smallint[] AND c.confrelid='erp.supplier_products'::regclass AND c.confkey=ARRAY[
              (SELECT attnum FROM pg_attribute WHERE attrelid='erp.supplier_products'::regclass AND attname='id'),
              (SELECT attnum FROM pg_attribute WHERE attrelid='erp.supplier_products'::regclass AND attname='product_id')
            ]::smallint[] AND c.confdeltype='r' AND c.confupdtype='a' AND c.confmatchtype='s'
              AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred))
            THEN RAISE EXCEPTION 'FK existente sobre purchase_details.supplier_product_id/product_id es incompatible.'; END IF;
        END $$`,
        `DO $$ DECLARE r RECORD; rel OID; named_idx REGCLASS; col TEXT; BEGIN
          FOR r IN SELECT * FROM (VALUES
            ('products','category_id','idx_products_category'),
            ('supplier_products','product_id','idx_supplier_products_product'),
            ('sales','sale_date','idx_sales_sale_date'),
            ('purchases','purchase_date','idx_purchases_purchase_date')
          ) AS expected(table_name,column_name,index_name) LOOP
            rel := to_regclass(format('erp.%I',r.table_name));
            col := r.column_name;
            IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=rel AND attname=col AND attnum>0 AND NOT attisdropped)
               AND r.table_name='sales'
               AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=rel AND attname='sold_at' AND attnum>0 AND NOT attisdropped) THEN
              col := 'sold_at';
            END IF;
            IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid=rel AND attname=col AND attnum>0 AND NOT attisdropped) THEN
              named_idx := to_regclass(format('erp.%I',r.index_name));
              IF named_idx IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
                WHERE i.indexrelid=named_idx AND i.indrelid=rel AND NOT i.indisunique
                  AND i.indislive AND i.indisvalid AND i.indisready AND i.indpred IS NULL AND i.indexprs IS NULL
                  AND i.indnkeyatts=1 AND i.indnatts=1 AND am.amname='btree'
                  AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                    JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                  WHERE k.ordinality<=i.indnkeyatts)=ARRAY[col::name]::name[]
                  AND EXISTS (SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                    WHERE opt.ordinality=1 AND opt.sort_flags IN (0,3))) THEN
                RAISE EXCEPTION 'El índice %.% no es un índice btree simple, no único, válido y listo sobre %.',r.table_name,r.index_name,col;
              END IF;
              IF EXISTS (
                SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
                WHERE i.indrelid=rel AND i.indnkeyatts=1 AND i.indnatts=1
                  AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                    JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                    WHERE k.ordinality<=i.indnkeyatts)=ARRAY[col::name]::name[]
                  AND (i.indisunique OR NOT i.indislive OR NOT i.indisvalid OR NOT i.indisready OR i.indpred IS NOT NULL
                    OR i.indexprs IS NOT NULL OR am.amname<>'btree' OR NOT EXISTS (
                      SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                      WHERE opt.ordinality=1 AND opt.sort_flags IN (0,3)))) THEN
                RAISE EXCEPTION 'Existe un índice incompatible sobre %.%.',r.table_name,col;
              END IF;
            END IF;
          END LOOP;
          IF to_regclass('erp.uq_products_barcode') IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM pg_index i WHERE i.indexrelid=to_regclass('erp.uq_products_barcode')
              AND i.indrelid='erp.products'::regclass AND i.indisunique AND i.indislive AND i.indisvalid AND i.indisready
              AND NOT i.indnullsnotdistinct AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['barcode']::name[]) THEN
            RAISE EXCEPTION 'El índice uq_products_barcode existente tiene una definición incompatible.';
          END IF;
          IF EXISTS (
            SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
            WHERE i.indrelid='erp.products'::regclass
              AND i.indnkeyatts=1 AND i.indnatts=1
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['barcode']::name[]
              AND (NOT i.indisunique OR NOT i.indislive OR NOT i.indisvalid OR NOT i.indisready OR i.indnullsnotdistinct OR i.indpred IS NOT NULL
                OR i.indexprs IS NOT NULL OR i.indnkeyatts<>1 OR i.indnatts<>1 OR am.amname<>'btree')) THEN
            RAISE EXCEPTION 'Existe un índice incompatible sobre products.barcode.';
          END IF;
          IF to_regclass('erp.uq_supplier_products') IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM pg_index i WHERE i.indexrelid=to_regclass('erp.uq_supplier_products')
              AND i.indrelid='erp.supplier_products'::regclass AND i.indisunique AND i.indislive AND i.indisvalid AND i.indisready
              AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=2 AND i.indnatts=2
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['supplier_id','product_id']::name[]) THEN
            RAISE EXCEPTION 'El índice uq_supplier_products existente tiene una definición incompatible.';
          END IF;
          IF to_regclass('erp.uq_supplier_products_id_product') IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM pg_index i WHERE i.indexrelid=to_regclass('erp.uq_supplier_products_id_product')
              AND i.indrelid='erp.supplier_products'::regclass AND i.indisunique AND i.indislive AND i.indisvalid AND i.indisready
              AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=2 AND i.indnatts=2
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['id','product_id']::name[]) THEN
            RAISE EXCEPTION 'El índice uq_supplier_products_id_product existente tiene una definición incompatible.';
          END IF;
        END $$`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM erp.products WHERE barcode IS NOT NULL
            GROUP BY barcode HAVING count(*)>1) THEN RAISE EXCEPTION 'Hay códigos de barras duplicados.'; END IF;
          IF EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid='erp.products'::regclass
            AND i.indisunique AND NOT i.indnullsnotdistinct AND i.indislive AND i.indisvalid AND i.indisready AND i.indpred IS NULL AND i.indexprs IS NULL
            AND i.indnkeyatts=1 AND i.indnatts=1
            AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
              JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
              WHERE k.ordinality<=i.indnkeyatts)=ARRAY['barcode']::name[]) THEN NULL;
          ELSIF EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid='erp.products'::regclass AND i.indislive
            AND i.indisunique AND i.indpred IS NULL AND i.indexprs IS NULL AND EXISTS (SELECT 1 FROM unnest(i.indkey) AS k(attnum)
              JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum WHERE a.attname='barcode'))
            THEN RAISE EXCEPTION 'Existe un índice único incompatible sobre products.barcode.';
          ELSIF to_regclass('erp.uq_products_barcode') IS NOT NULL
            THEN RAISE EXCEPTION 'El índice uq_products_barcode existe con una definición incompatible.';
          ELSE CREATE UNIQUE INDEX uq_products_barcode ON erp.products(barcode); END IF;
        END $$`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
            WHERE i.indrelid='erp.products'::regclass AND NOT i.indisunique AND i.indislive AND i.indisvalid AND i.indisready
              AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1 AND am.amname='btree'
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['category_id']::name[]
              AND EXISTS (SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                WHERE opt.ordinality=1 AND opt.sort_flags IN (0,3))) THEN NULL;
          ELSIF to_regclass('erp.idx_products_category') IS NOT NULL
            THEN RAISE EXCEPTION 'El índice idx_products_category existe con una definición incompatible.';
          ELSIF EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid='erp.products'::regclass AND i.indislive
            AND i.indnkeyatts=1 AND i.indnatts=1
            AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
              JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
              WHERE k.ordinality<=i.indnkeyatts)=ARRAY['category_id']::name[])
            THEN RAISE EXCEPTION 'Existe un índice incompatible sobre products.category_id.';
          ELSE CREATE INDEX idx_products_category ON erp.products(category_id); END IF;
        END $$`,

        `ALTER TABLE erp.suppliers ADD COLUMN IF NOT EXISTS trade_name VARCHAR(150)`,
        `ALTER TABLE erp.supplier_products ADD COLUMN IF NOT EXISTS supplier_sku VARCHAR(100)`,
        `ALTER TABLE erp.supplier_products ADD COLUMN IF NOT EXISTS reference_cost NUMERIC(12,2)`,
        `ALTER TABLE erp.supplier_products ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE`,
        `ALTER TABLE erp.supplier_products ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
        `ALTER TABLE erp.supplier_products ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM erp.supplier_products WHERE active IS NULL OR created_at IS NULL OR updated_at IS NULL)
            THEN RAISE EXCEPTION 'supplier_products contiene valores nulos en active o marcas de tiempo obligatorias.'; END IF;
          IF EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='erp.supplier_products'::regclass
            AND c.contype='f' AND c.conkey @> ARRAY[(SELECT attnum FROM pg_attribute
              WHERE attrelid='erp.supplier_products'::regclass AND attname='supplier_id')]::smallint[]
            AND NOT (c.confrelid='erp.suppliers'::regclass AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute
              WHERE attrelid='erp.suppliers'::regclass AND attname='id')]::smallint[] AND c.confdeltype='r' AND c.convalidated))
            THEN RAISE EXCEPTION 'Existe una FK incompatible sobre supplier_products.supplier_id.'; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='erp.supplier_products'::regclass
            AND c.contype='f' AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute
              WHERE attrelid='erp.supplier_products'::regclass AND attname='supplier_id')]::smallint[]
            AND c.confrelid='erp.suppliers'::regclass AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute
              WHERE attrelid='erp.suppliers'::regclass AND attname='id')]::smallint[] AND c.confdeltype='r'
              AND c.confupdtype='a' AND c.confmatchtype='s' AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred)
            THEN ALTER TABLE erp.supplier_products ADD CONSTRAINT fk_supplier_products_supplier
              FOREIGN KEY(supplier_id) REFERENCES erp.suppliers(id) ON DELETE RESTRICT; END IF;
          IF EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='erp.supplier_products'::regclass
            AND c.contype='f' AND c.conkey @> ARRAY[(SELECT attnum FROM pg_attribute
              WHERE attrelid='erp.supplier_products'::regclass AND attname='product_id')]::smallint[]
            AND NOT (c.confrelid='erp.products'::regclass AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute
              WHERE attrelid='erp.products'::regclass AND attname='id')]::smallint[] AND c.confdeltype='r' AND c.convalidated))
            THEN RAISE EXCEPTION 'Existe una FK incompatible sobre supplier_products.product_id.'; END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='erp.supplier_products'::regclass
            AND c.contype='f' AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute
              WHERE attrelid='erp.supplier_products'::regclass AND attname='product_id')]::smallint[]
            AND c.confrelid='erp.products'::regclass AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute
              WHERE attrelid='erp.products'::regclass AND attname='id')]::smallint[] AND c.confdeltype='r'
              AND c.confupdtype='a' AND c.confmatchtype='s' AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred)
            THEN ALTER TABLE erp.supplier_products ADD CONSTRAINT fk_supplier_products_product
              FOREIGN KEY(product_id) REFERENCES erp.products(id) ON DELETE RESTRICT; END IF;
          IF EXISTS (SELECT 1 FROM erp.supplier_products GROUP BY supplier_id,product_id HAVING count(*)>1)
            THEN RAISE EXCEPTION 'supplier_products contiene asociaciones duplicadas.'; END IF;
          IF to_regclass('erp.uq_supplier_products') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_index i
            WHERE i.indexrelid=to_regclass('erp.uq_supplier_products') AND i.indisunique AND i.indislive AND i.indisvalid
              AND i.indisready AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=2 AND i.indnatts=2 AND
              (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['supplier_id','product_id']::name[]) THEN
            RAISE EXCEPTION 'El índice uq_supplier_products tiene una definición incompatible.';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid='erp.supplier_products'::regclass
            AND i.indisunique AND i.indislive AND i.indisvalid AND i.indisready AND i.indpred IS NULL AND i.indexprs IS NULL
            AND i.indnkeyatts=2 AND i.indnatts=2
            AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
              JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
              WHERE k.ordinality<=i.indnkeyatts)=ARRAY['supplier_id','product_id']::name[]) THEN
            CREATE UNIQUE INDEX uq_supplier_products ON erp.supplier_products(supplier_id,product_id);
          END IF;
          IF to_regclass('erp.uq_supplier_products_id_product') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_index i
            WHERE i.indexrelid=to_regclass('erp.uq_supplier_products_id_product') AND i.indisunique AND i.indislive AND i.indisvalid
              AND i.indisready AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=2 AND i.indnatts=2 AND
              (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['id','product_id']::name[]) THEN
            RAISE EXCEPTION 'El índice uq_supplier_products_id_product tiene una definición incompatible.';
          END IF;
          IF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid='erp.supplier_products'::regclass
            AND i.indisunique AND i.indislive AND i.indisvalid AND i.indisready AND i.indpred IS NULL AND i.indexprs IS NULL
            AND i.indnkeyatts=2 AND i.indnatts=2
            AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
              JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
              WHERE k.ordinality<=i.indnkeyatts)=ARRAY['id','product_id']::name[]) THEN
            CREATE UNIQUE INDEX uq_supplier_products_id_product ON erp.supplier_products(id,product_id);
          END IF;
        END $$`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
            WHERE i.indrelid='erp.supplier_products'::regclass AND NOT i.indisunique AND i.indislive AND i.indisvalid AND i.indisready
              AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1 AND am.amname='btree'
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['product_id']::name[]
              AND EXISTS (SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                WHERE opt.ordinality=1 AND opt.sort_flags IN (0,3))) THEN NULL;
          ELSIF to_regclass('erp.idx_supplier_products_product') IS NOT NULL
            THEN RAISE EXCEPTION 'El índice idx_supplier_products_product tiene una definición incompatible.';
          ELSIF EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid='erp.supplier_products'::regclass AND i.indislive
            AND i.indnkeyatts=1 AND i.indnatts=1
            AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
              JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
              WHERE k.ordinality<=i.indnkeyatts)=ARRAY['product_id']::name[])
            THEN RAISE EXCEPTION 'Existe un índice incompatible sobre supplier_products.product_id.';
          ELSE CREATE INDEX idx_supplier_products_product ON erp.supplier_products(product_id); END IF;
        END $$`,

        // Preserve both image values if both legacy and canonical columns exist.
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='product_images' AND column_name='image_path')
             AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='product_images' AND column_name='image_url') THEN
            ALTER TABLE erp.product_images RENAME COLUMN image_path TO image_url;
          ELSIF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='product_images' AND column_name='image_path')
             AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='product_images' AND column_name='image_url') THEN
            UPDATE erp.product_images SET image_url=image_path WHERE image_url IS NULL AND image_path IS NOT NULL;
            IF EXISTS (SELECT 1 FROM erp.product_images WHERE image_url IS NOT NULL AND image_path IS NOT NULL AND image_url<>image_path)
              THEN RAISE EXCEPTION 'product_images.image_url y image_path contienen valores distintos.'; END IF;
            -- All application readers and writers use image_url. Keep legacy
            -- image_path and its data, but do not require new writes to fill it.
            ALTER TABLE erp.product_images ALTER COLUMN image_path DROP NOT NULL;
          END IF;
        END $$`,
        `ALTER TABLE erp.product_images ADD COLUMN IF NOT EXISTS image_url VARCHAR(500)`,
        `DO $$ BEGIN IF EXISTS (SELECT 1 FROM erp.product_images WHERE image_url IS NULL)
          THEN RAISE EXCEPTION 'product_images contiene filas sin URL de imagen.'; END IF; END $$`,
        `ALTER TABLE erp.product_images ALTER COLUMN image_url SET NOT NULL`,

        // Date conversion is allowed automatically only for empty naive columns.
        // There is no verified source-zone metadata in this migration.
        `DO $$ DECLARE typ oid; has_rows BOOLEAN; BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='sales' AND column_name='sold_at') THEN
            IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='sales' AND column_name='sale_date') THEN
              ALTER TABLE erp.sales RENAME COLUMN sold_at TO sale_date;
            ELSE
              SELECT atttypid INTO typ FROM pg_attribute WHERE attrelid='erp.sales'::regclass AND attname='sold_at' AND attnum>0 AND NOT attisdropped;
              IF typ='timestamp without time zone'::regtype AND EXISTS(SELECT 1 FROM erp.sales WHERE sold_at IS NOT NULL)
                THEN RAISE EXCEPTION 'sales.sold_at contiene fechas sin zona junto a sale_date; confirme la semántica de zona antes de reconciliar.'; END IF;
              IF typ<>'timestamp with time zone'::regtype AND typ<>'timestamp without time zone'::regtype
                THEN RAISE EXCEPTION 'sales.sold_at tiene un tipo no admitido: %.',format_type(typ,NULL); END IF;
              IF EXISTS (SELECT 1 FROM erp.sales WHERE sale_date IS NOT NULL AND sold_at IS NOT NULL AND sale_date<>sold_at)
                THEN RAISE EXCEPTION 'sales.sold_at y sale_date tienen fechas distintas.'; END IF;
              UPDATE erp.sales SET sale_date=sold_at WHERE sale_date IS NULL AND sold_at IS NOT NULL;
              ALTER TABLE erp.sales ALTER COLUMN sold_at DROP NOT NULL, ALTER COLUMN sold_at DROP DEFAULT;
            END IF;
          END IF;
          SELECT atttypid INTO typ FROM pg_attribute WHERE attrelid='erp.sales'::regclass AND attname='sale_date' AND attnum>0 AND NOT attisdropped;
          IF typ='timestamp without time zone'::regtype THEN
            SELECT EXISTS(SELECT 1 FROM erp.sales WHERE sale_date IS NOT NULL) INTO has_rows;
            IF has_rows THEN RAISE EXCEPTION 'sales.sale_date es TIMESTAMP sin zona y tiene datos; se requiere confirmar su zona semántica antes de convertir.'; END IF;
            ALTER TABLE erp.sales ALTER COLUMN sale_date TYPE TIMESTAMPTZ USING sale_date AT TIME ZONE 'UTC';
          ELSIF typ IS NOT NULL AND typ<>'timestamp with time zone'::regtype THEN
            RAISE EXCEPTION 'sales.sale_date tiene tipo %, incompatible con timestamp.',format_type(typ,NULL);
          END IF;
        END $$`,
        `ALTER TABLE erp.sales ADD COLUMN IF NOT EXISTS sale_date TIMESTAMPTZ`,
        `ALTER TABLE erp.sales ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12,2)`,
        `ALTER TABLE erp.sales ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12,2)`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='sales' AND column_name='igv') THEN
            IF EXISTS (SELECT 1 FROM erp.sales WHERE tax_amount IS NOT NULL AND igv IS NOT NULL AND tax_amount IS DISTINCT FROM igv)
              THEN RAISE EXCEPTION 'sales.igv y tax_amount discrepan; no se sobrescriben importes fiscales.'; END IF;
            UPDATE erp.sales SET tax_amount=igv WHERE tax_amount IS NULL AND igv IS NOT NULL;
            ALTER TABLE erp.sales ALTER COLUMN igv DROP NOT NULL, ALTER COLUMN igv DROP DEFAULT;
          END IF;
          IF EXISTS (SELECT 1 FROM erp.sales WHERE sale_date IS NULL)
            THEN RAISE EXCEPTION 'sales tiene fechas nulas sin fecha heredada para backfill.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.sales WHERE tax_amount IS NULL)
            THEN RAISE EXCEPTION 'sales tiene importes fiscales nulos sin valor heredado para backfill.'; END IF;
          UPDATE erp.sales SET discount_amount=0 WHERE discount_amount IS NULL;
          UPDATE erp.sales SET status='COMPLETADA' WHERE lower(btrim(status))='completed';
        END $$`,
        `ALTER TABLE erp.sales ALTER COLUMN sale_date SET DEFAULT NOW(), ALTER COLUMN sale_date SET NOT NULL,
          ALTER COLUMN discount_amount SET DEFAULT 0, ALTER COLUMN discount_amount SET NOT NULL,
          ALTER COLUMN tax_amount SET DEFAULT 0, ALTER COLUMN tax_amount SET NOT NULL`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
            WHERE i.indrelid='erp.sales'::regclass AND NOT i.indisunique AND i.indislive AND i.indisvalid AND i.indisready
              AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1 AND am.amname='btree'
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['sale_date']::name[]
              AND EXISTS (SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                WHERE opt.ordinality=1 AND opt.sort_flags IN (0,3))) THEN NULL;
          ELSIF to_regclass('erp.idx_sales_sale_date') IS NOT NULL
            THEN RAISE EXCEPTION 'El índice idx_sales_sale_date tiene una definición incompatible.';
          ELSIF EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid='erp.sales'::regclass AND i.indislive
            AND i.indnkeyatts=1 AND i.indnatts=1
            AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
              JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
              WHERE k.ordinality<=i.indnkeyatts)=ARRAY['sale_date']::name[])
            THEN RAISE EXCEPTION 'Existe un índice incompatible sobre sales.sale_date.';
          ELSE CREATE INDEX idx_sales_sale_date ON erp.sales(sale_date DESC); END IF;
        END $$`,

        // Payment aliases are copied only into NULL canonical values; conflicts abort.
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='payments' AND column_name='received_amount') THEN
            IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='payments' AND column_name='amount_received') THEN
              ALTER TABLE erp.payments RENAME COLUMN received_amount TO amount_received;
            ELSE
              IF EXISTS (SELECT 1 FROM erp.payments WHERE amount_received IS NOT NULL AND received_amount IS NOT NULL AND amount_received IS DISTINCT FROM received_amount)
                THEN RAISE EXCEPTION 'payments.received_amount y amount_received discrepan.'; END IF;
              UPDATE erp.payments SET amount_received=received_amount WHERE amount_received IS NULL AND received_amount IS NOT NULL;
            END IF;
          END IF;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='payments' AND column_name='reference') THEN
            IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='payments' AND column_name='reference_number') THEN
              ALTER TABLE erp.payments RENAME COLUMN reference TO reference_number;
            ELSE
              IF EXISTS (SELECT 1 FROM erp.payments WHERE reference_number IS NOT NULL AND reference IS NOT NULL AND reference_number IS DISTINCT FROM reference)
                THEN RAISE EXCEPTION 'payments.reference y reference_number discrepan.'; END IF;
              UPDATE erp.payments SET reference_number=reference WHERE reference_number IS NULL AND reference IS NOT NULL;
            END IF;
          END IF;
        END $$`,
        `ALTER TABLE erp.payments ADD COLUMN IF NOT EXISTS amount_received NUMERIC(12,2)`,
        `ALTER TABLE erp.payments ADD COLUMN IF NOT EXISTS reference_number VARCHAR(100)`,

        `DO $$ DECLARE typ oid; has_rows BOOLEAN; BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='purchases' AND column_name='purchased_at') THEN
            IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='purchases' AND column_name='purchase_date') THEN
              ALTER TABLE erp.purchases RENAME COLUMN purchased_at TO purchase_date;
            ELSE
              SELECT atttypid INTO typ FROM pg_attribute WHERE attrelid='erp.purchases'::regclass AND attname='purchased_at' AND attnum>0 AND NOT attisdropped;
              IF typ='timestamp without time zone'::regtype AND EXISTS(SELECT 1 FROM erp.purchases WHERE purchased_at IS NOT NULL)
                THEN RAISE EXCEPTION 'purchases.purchased_at contiene fechas sin zona junto a purchase_date; confirme la semántica de zona antes de reconciliar.'; END IF;
              IF typ<>'timestamp with time zone'::regtype AND typ<>'timestamp without time zone'::regtype
                THEN RAISE EXCEPTION 'purchases.purchased_at tiene un tipo no admitido: %.',format_type(typ,NULL); END IF;
              IF EXISTS (SELECT 1 FROM erp.purchases WHERE purchase_date IS NOT NULL AND purchased_at IS NOT NULL AND purchase_date<>purchased_at)
                THEN RAISE EXCEPTION 'purchases.purchased_at y purchase_date tienen fechas distintas.'; END IF;
              UPDATE erp.purchases SET purchase_date=purchased_at WHERE purchase_date IS NULL AND purchased_at IS NOT NULL;
              ALTER TABLE erp.purchases ALTER COLUMN purchased_at DROP NOT NULL, ALTER COLUMN purchased_at DROP DEFAULT;
            END IF;
          END IF;
          SELECT atttypid INTO typ FROM pg_attribute WHERE attrelid='erp.purchases'::regclass AND attname='purchase_date' AND attnum>0 AND NOT attisdropped;
          IF typ='timestamp without time zone'::regtype THEN
            SELECT EXISTS(SELECT 1 FROM erp.purchases WHERE purchase_date IS NOT NULL) INTO has_rows;
            IF has_rows THEN RAISE EXCEPTION 'purchases.purchase_date es TIMESTAMP sin zona y tiene datos; se requiere confirmar su zona semántica antes de convertir.'; END IF;
            ALTER TABLE erp.purchases ALTER COLUMN purchase_date TYPE TIMESTAMPTZ USING purchase_date AT TIME ZONE 'UTC';
          ELSIF typ IS NOT NULL AND typ<>'timestamp with time zone'::regtype THEN
            RAISE EXCEPTION 'purchases.purchase_date tiene tipo %, incompatible con timestamp.',format_type(typ,NULL);
          END IF;
        END $$`,
        `ALTER TABLE erp.purchases ADD COLUMN IF NOT EXISTS purchase_date TIMESTAMPTZ`,
        `ALTER TABLE erp.purchases ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ`,
        `ALTER TABLE erp.purchases ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12,2)`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='purchases' AND column_name='igv') THEN
            IF EXISTS (SELECT 1 FROM erp.purchases WHERE tax_amount IS NOT NULL AND igv IS NOT NULL AND tax_amount IS DISTINCT FROM igv)
              THEN RAISE EXCEPTION 'purchases.igv y tax_amount discrepan; no se sobrescriben importes fiscales.'; END IF;
            UPDATE erp.purchases SET tax_amount=igv WHERE tax_amount IS NULL AND igv IS NOT NULL;
            ALTER TABLE erp.purchases ALTER COLUMN igv DROP NOT NULL, ALTER COLUMN igv DROP DEFAULT;
          END IF;
          IF EXISTS (SELECT 1 FROM erp.purchases WHERE purchase_date IS NULL)
            THEN RAISE EXCEPTION 'purchases tiene fechas nulas sin fecha heredada para backfill.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.purchases WHERE tax_amount IS NULL)
            THEN RAISE EXCEPTION 'purchases tiene importes fiscales nulos sin valor heredado para backfill.'; END IF;
        END $$`,
        `ALTER TABLE erp.purchases ALTER COLUMN purchase_date SET DEFAULT NOW(), ALTER COLUMN purchase_date SET NOT NULL,
          ALTER COLUMN tax_amount SET DEFAULT 0, ALTER COLUMN tax_amount SET NOT NULL`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam
            WHERE i.indrelid='erp.purchases'::regclass AND NOT i.indisunique AND i.indislive AND i.indisvalid AND i.indisready
              AND i.indpred IS NULL AND i.indexprs IS NULL AND i.indnkeyatts=1 AND i.indnatts=1 AND am.amname='btree'
              AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
                JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
                WHERE k.ordinality<=i.indnkeyatts)=ARRAY['purchase_date']::name[]
              AND EXISTS (SELECT 1 FROM unnest(i.indoption) WITH ORDINALITY opt(sort_flags,ordinality)
                WHERE opt.ordinality=1 AND opt.sort_flags IN (0,3))) THEN NULL;
          ELSIF to_regclass('erp.idx_purchases_purchase_date') IS NOT NULL
            THEN RAISE EXCEPTION 'El índice idx_purchases_purchase_date tiene una definición incompatible.';
          ELSIF EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid='erp.purchases'::regclass AND i.indislive
            AND i.indnkeyatts=1 AND i.indnatts=1
            AND (SELECT array_agg(a.attname ORDER BY k.ordinality) FROM unnest(i.indkey) WITH ORDINALITY k(attnum,ordinality)
              JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
              WHERE k.ordinality<=i.indnkeyatts)=ARRAY['purchase_date']::name[])
            THEN RAISE EXCEPTION 'Existe un índice incompatible sobre purchases.purchase_date.';
          ELSE CREATE INDEX idx_purchases_purchase_date ON erp.purchases(purchase_date DESC); END IF;
        END $$`,

        // AJUSTE uses the signed change from reliable before/after snapshots.
        `ALTER TABLE erp.stock_movements ADD COLUMN IF NOT EXISTS quantity_change INTEGER`,
        `ALTER TABLE erp.stock_movements ADD COLUMN IF NOT EXISTS reason TEXT`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM erp.stock_movements WHERE movement_type IS NULL
            OR upper(movement_type) NOT IN ('ENTRADA','SALIDA','AJUSTE'))
            THEN RAISE EXCEPTION 'stock_movements contiene movement_type desconocido.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.stock_movements WHERE upper(movement_type)='AJUSTE')
            THEN RAISE EXCEPTION 'Hay movimientos AJUSTE; no se inferirá su signo. Revise manualmente snapshots, secuencia por producto y stock actual.'; END IF;
          UPDATE erp.stock_movements SET quantity_change=CASE
            WHEN upper(movement_type)='SALIDA' THEN -abs(quantity)
            WHEN upper(movement_type)='ENTRADA' THEN abs(quantity) END;
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='erp' AND table_name='stock_movements' AND column_name='notes') THEN
            UPDATE erp.stock_movements SET reason=notes WHERE reason IS NULL AND notes IS NOT NULL;
          END IF;
          IF EXISTS (SELECT 1 FROM erp.stock_movements WHERE quantity_change IS NULL)
            THEN RAISE EXCEPTION 'stock_movements contiene filas sin cantidad reconciliable.'; END IF;
        END $$`,
        `ALTER TABLE erp.stock_movements ALTER COLUMN quantity_change SET NOT NULL`,

        // Build supplier/product associations, then use an unambiguous UPDATE.
        `ALTER TABLE erp.purchase_details ADD COLUMN IF NOT EXISTS supplier_product_id INTEGER`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM erp.purchase_details pd JOIN erp.purchases pu ON pu.id=pd.purchase_id
            LEFT JOIN erp.supplier_products sp ON sp.supplier_id=pu.supplier_id AND sp.product_id=pd.product_id
            WHERE sp.id IS NULL GROUP BY pu.supplier_id,pd.product_id
            HAVING count(DISTINCT pd.unit_cost)>1 OR
              (count(DISTINCT pd.unit_cost)>0 AND count(*) FILTER (WHERE pd.unit_cost IS NULL)>0))
            THEN RAISE EXCEPTION 'Compras del mismo proveedor/producto tienen costos incompatibles; revise reference_cost antes del backfill.'; END IF;
        END $$`,
        `INSERT INTO erp.supplier_products(supplier_id,product_id,reference_cost)
          SELECT pu.supplier_id,pd.product_id,min(pd.unit_cost) FROM erp.purchase_details pd
          JOIN erp.purchases pu ON pu.id=pd.purchase_id
          WHERE NOT EXISTS (SELECT 1 FROM erp.supplier_products sp
            WHERE sp.supplier_id=pu.supplier_id AND sp.product_id=pd.product_id)
          GROUP BY pu.supplier_id,pd.product_id
          ON CONFLICT (supplier_id,product_id) DO NOTHING`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM erp.purchase_details pd LEFT JOIN erp.purchases pu ON pu.id=pd.purchase_id
            LEFT JOIN erp.supplier_products sp ON sp.supplier_id=pu.supplier_id AND sp.product_id=pd.product_id
            WHERE pu.id IS NULL OR sp.id IS NULL)
            THEN RAISE EXCEPTION 'purchase_details contiene compras huérfanas o sin asociación proveedor-producto.'; END IF;
        END $$`,
        `UPDATE erp.purchase_details pd SET supplier_product_id=sp.id
          FROM erp.purchases pu, erp.supplier_products sp
          WHERE pu.id=pd.purchase_id AND sp.supplier_id=pu.supplier_id AND sp.product_id=pd.product_id
            AND pd.supplier_product_id IS DISTINCT FROM sp.id`,
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM erp.purchase_details pd LEFT JOIN erp.supplier_products sp
            ON sp.id=pd.supplier_product_id AND sp.product_id=pd.product_id
            LEFT JOIN erp.purchases pu ON pu.id=pd.purchase_id AND pu.supplier_id=sp.supplier_id
            WHERE pd.supplier_product_id IS NULL OR sp.id IS NULL OR pu.id IS NULL)
            THEN RAISE EXCEPTION 'purchase_details tiene asociaciones proveedor-producto nulas o incompatibles.'; END IF;
        END $$`,
        `ALTER TABLE erp.purchase_details ALTER COLUMN supplier_product_id SET NOT NULL`,
        `DO $$ DECLARE ok BOOLEAN; BEGIN
          SELECT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid='erp.purchase_details'::regclass
            AND c.contype='f' AND c.conkey=ARRAY[
              (SELECT attnum FROM pg_attribute WHERE attrelid='erp.purchase_details'::regclass AND attname='supplier_product_id'),
              (SELECT attnum FROM pg_attribute WHERE attrelid='erp.purchase_details'::regclass AND attname='product_id')
            ]::smallint[] AND c.confrelid='erp.supplier_products'::regclass AND c.confkey=ARRAY[
              (SELECT attnum FROM pg_attribute WHERE attrelid='erp.supplier_products'::regclass AND attname='id'),
              (SELECT attnum FROM pg_attribute WHERE attrelid='erp.supplier_products'::regclass AND attname='product_id')
            ]::smallint[] AND c.confdeltype='r' AND c.confupdtype='a' AND c.confmatchtype='s'
            AND c.convalidated AND NOT c.condeferrable AND NOT c.condeferred) INTO ok;
          IF NOT ok THEN
            IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='erp.purchase_details'::regclass
              AND contype='f' AND conkey @> ARRAY[(SELECT attnum FROM pg_attribute
                WHERE attrelid='erp.purchase_details'::regclass AND attname='supplier_product_id')]::smallint[])
              THEN RAISE EXCEPTION 'Existe una FK incompatible sobre purchase_details.supplier_product_id.'; END IF;
            ALTER TABLE erp.purchase_details ADD CONSTRAINT fk_purchase_detail_supplier_product
              FOREIGN KEY(supplier_product_id,product_id) REFERENCES erp.supplier_products(id,product_id) ON DELETE RESTRICT;
          END IF;
        END $$`,

        // Postconditions: all referential values must resolve before commit.
        `DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM erp.product_categories GROUP BY lower(btrim(name)) HAVING count(*)>1)
            THEN RAISE EXCEPTION 'Validación final fallida: quedan categorías ambiguas por mayúsculas o espacios.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.products p LEFT JOIN erp.product_categories c ON c.id=p.category_id
            WHERE p.category_id IS NOT NULL AND c.id IS NULL)
            THEN RAISE EXCEPTION 'Validación final fallida: products.category_id huérfano.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.products p JOIN erp.product_categories c ON c.id=p.category_id
            WHERE p.category_id IS NOT NULL AND p.category IS NOT NULL AND btrim(p.category)<>''
              AND lower(btrim(p.category))<>lower(btrim(c.name)))
            THEN RAISE EXCEPTION 'Validación final fallida: products.category contradice category_id.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.purchase_details pd LEFT JOIN erp.supplier_products sp
            ON sp.id=pd.supplier_product_id AND sp.product_id=pd.product_id WHERE sp.id IS NULL)
            THEN RAISE EXCEPTION 'Validación final fallida: detalle de compra huérfano.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.purchase_details pd JOIN erp.purchases pu ON pu.id=pd.purchase_id
            JOIN erp.supplier_products sp ON sp.id=pd.supplier_product_id
            WHERE sp.product_id<>pd.product_id OR sp.supplier_id<>pu.supplier_id)
            THEN RAISE EXCEPTION 'Validación final fallida: asociación proveedor-producto no coincide con la compra.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.product_images WHERE image_url IS NULL)
            THEN RAISE EXCEPTION 'Validación final fallida: product_images.image_url contiene NULL.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.stock_movements WHERE upper(movement_type)='AJUSTE')
            THEN RAISE EXCEPTION 'Validación final fallida: hay movimientos AJUSTE no reconciliados.'; END IF;
          IF EXISTS (SELECT 1 FROM erp.sales WHERE sale_date IS NULL OR tax_amount IS NULL OR discount_amount IS NULL)
             OR EXISTS (SELECT 1 FROM erp.purchases WHERE purchase_date IS NULL OR tax_amount IS NULL)
             OR EXISTS (SELECT 1 FROM erp.stock_movements WHERE quantity_change IS NULL)
            THEN RAISE EXCEPTION 'Validación final fallida: hay valores canónicos obligatorios nulos.'; END IF;
        END $$`,
      ]

      for (const statement of statements) await db.rawQuery(statement)
    })
  }

  /**
   * Data rewrites are not generally reversible after new application writes.
   * Refuse rollback rather than silently losing values or constraints.
   */
  async down() {
    throw new Error(
      'Esta migración es forward-only. Restaura una copia de seguridad o prepara una reversión revisada para esta base.'
    )
  }
}

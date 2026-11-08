import * as SQLite from 'expo-sqlite';
import type { CounterProduct } from './counterApi';
import type { CounterStore, HeldCounterBill, PendingCounterSale } from './counterStoreTypes';

let database: Promise<SQLite.SQLiteDatabase> | null=null;
async function db() {
  if(!database) database=SQLite.openDatabaseAsync('bolovyapar-counter.db').then(async(value)=>{
    await value.execAsync(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS catalog(user_id TEXT NOT NULL,id TEXT NOT NULL,
        name_key TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(user_id,id));
      CREATE INDEX IF NOT EXISTS catalog_name_idx ON catalog(user_id,name_key);
      CREATE TABLE IF NOT EXISTS catalog_aliases(user_id TEXT NOT NULL,alias_key TEXT NOT NULL,
        product_id TEXT NOT NULL,PRIMARY KEY(user_id,alias_key,product_id));
      CREATE TABLE IF NOT EXISTS held_bills(user_id TEXT NOT NULL,id TEXT NOT NULL,
        payload TEXT NOT NULL,saved_at TEXT NOT NULL,PRIMARY KEY(user_id,id));
      CREATE TABLE IF NOT EXISTS pending_sales(user_id TEXT NOT NULL,id TEXT NOT NULL,
        payload TEXT NOT NULL,created_at TEXT NOT NULL,last_error TEXT,
        PRIMARY KEY(user_id,id));`);
    return value;
  }).catch((error)=>{database=null;throw error;});
  return database;
}
const key=(value:string)=>value.normalize('NFKC').toLocaleLowerCase('en-IN').trim().replace(/\s+/g,' ');

export const counterStore: CounterStore={
  async saveCatalog(userId,products) {
    const connection=await db();
    await connection.withTransactionAsync(async()=>{
      await connection.runAsync('delete from catalog where user_id=?',userId);
      await connection.runAsync('delete from catalog_aliases where user_id=?',userId);
      for(const product of products) {
        await connection.runAsync('insert into catalog(user_id,id,name_key,payload) values(?,?,?,?)',
          userId,product.id,key(product.name),JSON.stringify(product));
        for(const alias of [product.name,...product.aliases])
          await connection.runAsync('insert or ignore into catalog_aliases(user_id,alias_key,product_id) values(?,?,?)',
            userId,key(alias),product.id);
      }
    });
  },
  async patchCatalog(userId,products) {
    if(!products.length)return;
    const connection=await db();
    for(const product of products) {
      const row=await connection.getFirstAsync<{payload:string}>(
        'select payload from catalog where user_id=? and id=?',userId,product.id);
      if(!row)continue;
      const merged={...(JSON.parse(row.payload) as CounterProduct),...product};
      await connection.runAsync('update catalog set payload=?,name_key=? where user_id=? and id=?',
        JSON.stringify(merged),key(merged.name),userId,product.id);
    }
  },
  async loadCatalog(userId) {
    const rows=await(await db()).getAllAsync<{payload:string}>(
      'select payload from catalog where user_id=? order by name_key',userId);
    return rows.map((row)=>JSON.parse(row.payload) as CounterProduct);
  },
  async saveHeld(userId,bill) {
    await(await db()).runAsync(`insert into held_bills(user_id,id,payload,saved_at) values(?,?,?,?)
      on conflict(user_id,id) do update set payload=excluded.payload,saved_at=excluded.saved_at`,
      userId,bill.id,JSON.stringify(bill),bill.savedAt);
  },
  async held(userId) {
    const rows=await(await db()).getAllAsync<{payload:string}>(
      'select payload from held_bills where user_id=? order by saved_at desc',userId);
    return rows.map((row)=>JSON.parse(row.payload) as HeldCounterBill);
  },
  async removeHeld(userId,id) {await(await db()).runAsync('delete from held_bills where user_id=? and id=?',userId,id);},
  async queueSale(userId,input) {
    await(await db()).runAsync(`insert or ignore into pending_sales(user_id,id,payload,created_at)
      values(?,?,?,?)`,userId,input.id,JSON.stringify(input),new Date().toISOString());
  },
  async pendingSales(userId) {
    const rows=await(await db()).getAllAsync<{id:string;payload:string;created_at:string;last_error:string|null}>(
      'select id,payload,created_at,last_error from pending_sales where user_id=? order by created_at',userId);
    return rows.map((row)=>({id:row.id,input:JSON.parse(row.payload) as PendingCounterSale['input'],
      createdAt:row.created_at,lastError:row.last_error}));
  },
  async removeSale(userId,id) {await(await db()).runAsync('delete from pending_sales where user_id=? and id=?',userId,id);},
  async saleError(userId,id,error) {await(await db()).runAsync(
    'update pending_sales set last_error=? where user_id=? and id=?',error.slice(0,300),userId,id);}
};

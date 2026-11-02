import * as SQLite from 'expo-sqlite';
import type { PendingOperation } from './businessStore';

let database: Promise<SQLite.SQLiteDatabase> | null = null;
async function db() {
  if (!database) database=SQLite.openDatabaseAsync('bolovyapar-business.db').then(async (value)=>{
    await value.execAsync(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS snapshots(user_id TEXT NOT NULL,kind TEXT NOT NULL,key TEXT NOT NULL,
        payload TEXT NOT NULL,saved_at TEXT NOT NULL,PRIMARY KEY(user_id,kind,key));
      CREATE TABLE IF NOT EXISTS pending_operations(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,kind TEXT NOT NULL,
        order_id TEXT NOT NULL,payload TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,last_error TEXT,
        retry_at TEXT,created_at TEXT NOT NULL);`);
    return value;
  }).catch((error)=>{database=null;throw error;});
  return database;
}
export const businessStore={
  async save<T>(userId:string,kind:string,key:string,value:T) {
    const connection=await db();
    await connection.runAsync(`insert into snapshots(user_id,kind,key,payload,saved_at) values(?,?,?,?,?)
      on conflict(user_id,kind,key) do update set payload=excluded.payload,saved_at=excluded.saved_at`,
      userId,kind,key,JSON.stringify(value),new Date().toISOString());
  },
  async load<T>(userId:string,kind:string,key:string):Promise<T|null> {
    const row=await (await db()).getFirstAsync<{payload:string}>(
      'select payload from snapshots where user_id=? and kind=? and key=?',userId,kind,key);
    return row?JSON.parse(row.payload) as T:null;
  },
  async queue(operation:PendingOperation) {
    await (await db()).runAsync(`insert or ignore into pending_operations
      (id,user_id,kind,order_id,payload,attempts,last_error,retry_at,created_at) values(?,?,?,?,?,?,?,?,?)`,
      operation.id,operation.userId,operation.kind,operation.orderId,JSON.stringify(operation.payload),
      operation.attempts,operation.lastError,operation.retryAt,new Date().toISOString());
  },
  async pending(userId:string):Promise<PendingOperation[]> {
    const rows=await (await db()).getAllAsync<{id:string;user_id:string;kind:'payment'|'dispatch';order_id:string;
      payload:string;attempts:number;last_error:string|null;retry_at:string|null}>(
      'select * from pending_operations where user_id=? order by created_at,id',userId);
    return rows.map((row)=>({id:row.id,userId:row.user_id,kind:row.kind,orderId:row.order_id,
      payload:JSON.parse(row.payload) as object,attempts:row.attempts,lastError:row.last_error,retryAt:row.retry_at}));
  },
  async retry(userId:string,id:string,error:string) {
    const row=await (await db()).getFirstAsync<{attempts:number}>(
      'select attempts from pending_operations where id=? and user_id=?',id,userId);
    const retryAt=new Date(Date.now()+Math.min(3600000,10000*2**Math.min((row?.attempts??0)+1,8))).toISOString();
    await (await db()).runAsync(`update pending_operations set attempts=attempts+1,last_error=?,retry_at=?
      where id=? and user_id=?`,error.slice(0,300),retryAt,id,userId);
  },
  async remove(userId:string,id:string) {await (await db()).runAsync('delete from pending_operations where id=? and user_id=?',id,userId);},
  async clear(userId:string) {
    const connection=await db();
    await connection.runAsync('delete from snapshots where user_id=?',userId);
    await connection.runAsync('delete from pending_operations where user_id=?',userId);
  }
};

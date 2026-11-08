import type { CounterProduct } from './counterApi';
import type { CounterStore, HeldCounterBill, PendingCounterSale } from './counterStoreTypes';

type Data={catalog:CounterProduct[];held:HeldCounterBill[];pending:PendingCounterSale[]};
const key=(userId:string)=>`bolovyapar-counter-${userId}`;
function read(userId:string):Data {
  try {const saved=JSON.parse(localStorage.getItem(key(userId))??'') as Partial<Data>;
    return {catalog:saved.catalog??[],held:saved.held??[],pending:saved.pending??[]};}
  catch {return {catalog:[],held:[],pending:[]};}
}
function write(userId:string,data:Data) {localStorage.setItem(key(userId),JSON.stringify(data));}

export const counterStore:CounterStore={
  async saveCatalog(userId,products) {const data=read(userId);data.catalog=products;write(userId,data);},
  async patchCatalog(userId,products) {if(!products.length)return;const data=read(userId);
    const updates=new Map(products.map((product)=>[product.id,product]));
    data.catalog=data.catalog.map((product)=>updates.has(product.id)?
      {...product,...updates.get(product.id)}:product);write(userId,data);},
  async loadCatalog(userId) {return read(userId).catalog;},
  async saveHeld(userId,bill) {const data=read(userId);data.held=[bill,...data.held.filter((item)=>item.id!==bill.id)];write(userId,data);},
  async held(userId) {return read(userId).held.sort((a,b)=>b.savedAt.localeCompare(a.savedAt));},
  async removeHeld(userId,id) {const data=read(userId);data.held=data.held.filter((item)=>item.id!==id);write(userId,data);},
  async queueSale(userId,input) {const data=read(userId);if(!data.pending.some((item)=>item.id===input.id))
    data.pending.push({id:input.id,input,createdAt:new Date().toISOString(),lastError:null});write(userId,data);},
  async pendingSales(userId) {return read(userId).pending;},
  async removeSale(userId,id) {const data=read(userId);data.pending=data.pending.filter((item)=>item.id!==id);write(userId,data);},
  async saleError(userId,id,error) {const data=read(userId);data.pending=data.pending.map((item)=>item.id===id?
    {...item,lastError:error.slice(0,300)}:item);write(userId,data);}
};

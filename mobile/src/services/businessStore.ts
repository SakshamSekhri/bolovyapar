export type PendingOperation = { id: string; userId: string; kind: 'payment' | 'dispatch';
  orderId: string; payload: object; attempts: number; lastError: string | null; retryAt: string | null };

const key=(userId:string)=>`bolovyapar-business-${userId}`;
type Data={snapshots:Record<string,unknown>;pending:PendingOperation[]};
function read(userId:string):Data {
  try {return JSON.parse(localStorage.getItem(key(userId))??'') as Data;}
  catch {return {snapshots:{},pending:[]};}
}
function write(userId:string,data:Data) {localStorage.setItem(key(userId),JSON.stringify(data));}
export const businessStore={
  async save<T>(userId:string,kind:string,itemKey:string,value:T) {
    const data=read(userId);data.snapshots[`${kind}:${itemKey}`]=value;write(userId,data);
  },
  async load<T>(userId:string,kind:string,itemKey:string):Promise<T|null> {
    return (read(userId).snapshots[`${kind}:${itemKey}`] as T|undefined)??null;
  },
  async queue(operation:PendingOperation) {
    const data=read(operation.userId);
    if(!data.pending.some((item)=>item.id===operation.id)) data.pending.push(operation);
    write(operation.userId,data);
  },
  async pending(userId:string) {return read(userId).pending;},
  async retry(userId:string,id:string,error:string) {
    const data=read(userId),item=data.pending.find((op)=>op.id===id);
    if(item){item.attempts++;item.lastError=error.slice(0,300);
      item.retryAt=new Date(Date.now()+Math.min(3600000,10000*2**Math.min(item.attempts,8))).toISOString();write(userId,data);}
  },
  async remove(userId:string,id:string) {
    const data=read(userId);data.pending=data.pending.filter((item)=>item.id!==id);write(userId,data);
  },
  async clear(userId:string) {localStorage.removeItem(key(userId));}
};

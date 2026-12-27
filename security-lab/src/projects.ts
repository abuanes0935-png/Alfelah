import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { requirePermission, type NeonTokenVerifier } from "./auth.js";
import type { SqlExecutor } from "./sessions.js";

const baseSchema=z.object({
 clientId:z.string().uuid(),name:z.string().trim().min(2).max(180),
 serviceType:z.string().trim().max(100).optional().default(""),
 description:z.string().trim().max(3000).optional().default(""),
 status:z.enum(["lead","quoted","approved","in_progress","review","completed","on_hold","cancelled","archived"]).optional().default("lead"),
 budget:z.coerce.number().min(0).max(999999999999).optional().default(0),
 amountPaid:z.coerce.number().min(0).max(999999999999).optional().default(0),
 currency:z.enum(["ETB","USD","SAR"]).optional().default("ETB"),
 dueDate:z.string().date().nullable().optional()
}).strict();
const schema=baseSchema.refine(v=>v.amountPaid===0,{message:"Record project payments through Finance Management after creating the project"});
const patch=z.object({
 clientId:z.string().uuid().optional(),name:z.string().trim().min(2).max(180).optional(),
 serviceType:z.string().trim().max(100).optional(),description:z.string().trim().max(3000).optional(),
 status:z.enum(["lead","quoted","approved","in_progress","review","completed","on_hold","cancelled","archived"]).optional(),
 budget:z.coerce.number().min(0).max(999999999999).optional(),
 amountPaid:z.coerce.number().min(0).max(999999999999).optional(),
 currency:z.enum(["ETB","USD","SAR"]).optional(),dueDate:z.string().date().nullable().optional(),
 confirmFinancialChange:z.boolean().optional().default(false)
}).strict().refine(v=>Object.keys(v).some(k=>k!=="confirmFinancialChange")).refine(v=>v.budget===undefined||v.amountPaid===undefined||v.amountPaid<=v.budget,{message:"Amount paid cannot exceed the project budget"});
const id=z.string().uuid();
const invalid=(reply:FastifyReply)=>reply.code(400).send({error:"Invalid project data"});
export async function registerProjectRoutes(app:FastifyInstance,db?:SqlExecutor,verifyToken?:NeonTokenVerifier):Promise<void>{
 if(!db){
  app.get("/projects",async(_q,r)=>r.code(503).send({error:"Service unavailable"}));
  app.post("/projects",async(_q,r)=>r.code(503).send({error:"Service unavailable"}));
  app.patch("/projects/:id",async(_q,r)=>r.code(503).send({error:"Service unavailable"}));
  return;
 }
 app.get("/projects",{preHandler:requirePermission(db,"records:read",verifyToken)},async(req,reply)=>{
  reply.header("cache-control","no-store");const c=req.authContext;if(!c)return reply.code(401).send({error:"Unauthorized"});
  const parsed=z.object({q:z.string().trim().max(100).optional().default(""),status:z.string().optional(),includeArchived:z.enum(["true","false"]).optional().default("false")}).safeParse(req.query);if(!parsed.success)return invalid(reply);
  const result=await db.query(`SELECT p.id,p.client_id AS "clientId",c.name AS "clientName",p.name,p.service_type AS "serviceType",p.description,p.status,p.budget::float8 AS budget,p.amount_paid::float8 AS "amountPaid",p.currency,p.due_date AS "dueDate",p.archived_from_status AS "archivedFromStatus",p.created_at AS "createdAt",p.updated_at AS "updatedAt"
   FROM public.projects p JOIN public.clients c ON c.id=p.client_id AND c.tenant_id=p.tenant_id
   WHERE p.tenant_id=$1 AND ($2::boolean OR p.status<>'archived') AND ($3='' OR p.name ILIKE '%'||$3||'%' OR c.name ILIKE '%'||$3||'%') AND ($4::text IS NULL OR p.status=$4)
   ORDER BY p.updated_at DESC LIMIT 100`,[c.membership.tenantId,parsed.data.includeArchived==="true",parsed.data.q,parsed.data.status||null]);
  return reply.send({projects:result.rows});
 });
 app.post("/projects",{preHandler:requirePermission(db,"records:write",verifyToken)},async(req,reply)=>{
  const c=req.authContext;if(!c)return reply.code(401).send({error:"Unauthorized"});const p=schema.safeParse(req.body);if(!p.success)return invalid(reply);const v=p.data;
  const result=await db.query(`WITH created AS (
   INSERT INTO public.projects(tenant_id,client_id,name,service_type,description,status,budget,amount_paid,currency,due_date,created_by,updated_by)
   SELECT $1,cl.id,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11 FROM public.clients cl WHERE cl.id=$2 AND cl.tenant_id=$1 AND cl.status<>'archived'
   RETURNING *
  ), audit AS (INSERT INTO public.audit_events(tenant_id,actor_user_id,event_type,target_type,target_id,details)
   SELECT tenant_id,$11,'project.created','project',id::text,jsonb_build_object('name',name,'status',status) FROM created)
  SELECT id,client_id AS "clientId",name,service_type AS "serviceType",description,status,budget::float8 AS budget,amount_paid::float8 AS "amountPaid",currency,due_date AS "dueDate" FROM created`,
  [c.membership.tenantId,v.clientId,v.name,v.serviceType,v.description,v.status,v.budget,v.amountPaid,v.currency,v.dueDate||null,c.session.userId]);
  if(!result.rows[0])return reply.code(404).send({error:"Client not found in this workspace"});return reply.code(201).send({project:result.rows[0]});
 });
 app.patch("/projects/:id",{preHandler:requirePermission(db,"records:write",verifyToken)},async(req,reply)=>{
  const c=req.authContext;if(!c)return reply.code(401).send({error:"Unauthorized"});const params=z.object({id}).safeParse(req.params),p=patch.safeParse(req.body);if(!params.success||!p.success)return invalid(reply);const v=p.data;
  const result=await db.query(`WITH updated AS (UPDATE public.projects SET
   client_id=COALESCE($3,client_id),name=COALESCE($4,name),service_type=COALESCE($5,service_type),description=COALESCE($6,description),status=COALESCE($7::text,status),archived_from_status=CASE WHEN $7::text='archived' AND status<>'archived' THEN status WHEN status='archived' AND $7::text IS NOT NULL AND $7::text<>'archived' THEN NULL ELSE archived_from_status END,budget=COALESCE($8,budget),amount_paid=COALESCE($9,amount_paid),currency=COALESCE($10,currency),due_date=CASE WHEN $11::boolean THEN $12::date ELSE due_date END,updated_by=$13,updated_at=now()
   WHERE tenant_id=$1 AND id=$2 AND (status<>'archived' OR $7::text IS NOT NULL) AND ( $3::uuid IS NULL OR EXISTS(SELECT 1 FROM public.clients cl WHERE cl.id=$3 AND cl.tenant_id=$1 AND cl.status<>'archived')) AND COALESCE($9,amount_paid)<=COALESCE($8,budget) AND ($9::numeric IS NULL OR $9=amount_paid) AND ($15::boolean OR (($8::numeric IS NULL OR $8=budget) AND ($10::text IS NULL OR $10=currency)))
   RETURNING *),audit AS(INSERT INTO public.audit_events(tenant_id,actor_user_id,event_type,target_type,target_id,details) SELECT tenant_id,$13,'project.updated','project',id::text,jsonb_build_object('changedFields',$14::jsonb,'financialSnapshot',jsonb_build_object('budget',budget,'amountPaid',amount_paid,'currency',currency)) FROM updated)
   SELECT id,client_id AS "clientId",name,service_type AS "serviceType",description,status,budget::float8 AS budget,amount_paid::float8 AS "amountPaid",currency,due_date AS "dueDate" FROM updated`,
  [c.membership.tenantId,params.data.id,v.clientId??null,v.name??null,v.serviceType??null,v.description??null,v.status??null,v.budget??null,v.amountPaid??null,v.currency??null,Object.prototype.hasOwnProperty.call(v,"dueDate"),v.dueDate??null,c.session.userId,JSON.stringify(Object.keys(v).filter(k=>k!=="confirmFinancialChange")),v.confirmFinancialChange===true]);
  if(!result.rows[0])return reply.code(404).send({error:"Project not found or values are invalid"});return reply.send({project:result.rows[0]});
 });
 app.post("/projects/:id/restore",{preHandler:requirePermission(db,"records:write",verifyToken)},async(req,reply)=>{
  const c=req.authContext;if(!c)return reply.code(401).send({error:"Unauthorized"});const params=z.object({id}).safeParse(req.params);if(!params.success)return invalid(reply);
  const result=await db.query(`WITH restored AS(UPDATE public.projects SET status=COALESCE(archived_from_status,'lead'),archived_from_status=NULL,updated_by=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2 AND status='archived' RETURNING *),audit AS(INSERT INTO public.audit_events(tenant_id,actor_user_id,event_type,target_type,target_id,details) SELECT tenant_id,$3,'project.restored','project',id::text,jsonb_build_object('name',name,'status',status,'financialSnapshot',jsonb_build_object('budget',budget,'amountPaid',amount_paid,'currency',currency)) FROM restored) SELECT id FROM restored`,[c.membership.tenantId,params.data.id,c.session.userId]);
  if(!result.rows[0])return reply.code(404).send({error:"Archived project not found"});return reply.send({restored:true});
 });

}

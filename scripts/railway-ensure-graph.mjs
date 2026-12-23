#!/usr/bin/env node
// Create the production graph-control service if it is missing, then print
// its public hostname. Project tokens cannot `railway link`, so this talks
// to the Railway API directly.
//
//   node scripts/railway-ensure-graph.mjs <projectId>
//
// Needs RAILWAY_API_TOKEN. Prints host=<hostname> on success.

const projectId = process.argv[2];
const token = process.env.RAILWAY_API_TOKEN;
const SERVICE = "graph-control";
const ENVIRONMENT = "production";

if (!projectId || !token) {
  console.error("usage: railway-ensure-graph.mjs <projectId> (RAILWAY_API_TOKEN required)");
  process.exit(1);
}

const API = "https://backboard.railway.com/graphql/v2";
const HEADER_SETS = [
  { Authorization: `Bearer ${token}` },
  { "Project-Access-Token": token },
];

let headers = null;

async function gql(query, variables = {}) {
  const attempts = headers ? [headers] : HEADER_SETS;
  let last = null;
  for (const set of attempts) {
    const res = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "kaviar-ci", ...set },
      body: JSON.stringify({ query, variables }),
    });
    const text = await res.text();
    if (!res.ok) {
      last = `HTTP ${res.status} ${text.slice(0, 200)}`;
      continue;
    }
    const body = JSON.parse(text);
    if (body.errors?.length) {
      last = body.errors.map((e) => e.message).join("; ");
      continue;
    }
    headers = set;
    return body.data;
  }
  throw new Error(last ?? "no response");
}

const PROJECT = `query($id:String!){
  project(id:$id){
    environments{edges{node{id name}}}
    services{edges{node{id name serviceInstances{edges{node{environmentId}}}}}}
  }
}`;

const CONFIG = `query($id:String!){environment(id:$id){config}}`;

const CREATE = `mutation($input:ServiceCreateInput!){
  serviceCreate(input:$input){id name}
}`;

const DOMAIN = `mutation($input:ServiceDomainCreateInput!){
  serviceDomainCreate(input:$input){domain}
}`;

const COMMIT = `mutation($environmentId:String!,$patch:EnvironmentConfig!,$message:String!){
  environmentPatchCommit(environmentId:$environmentId,patch:$patch,commitMessage:$message,skipDeploys:true)
}`;

function environmentId(project) {
  const hit = (project.environments?.edges ?? []).find((edge) => edge.node?.name === ENVIRONMENT);
  return hit ? hit.node.id : null;
}

function findService(project) {
  const hit = (project.services?.edges ?? []).find((edge) => edge.node?.name === SERVICE);
  if (!hit) return null;
  return {
    id: hit.node.id,
    environmentIds: (hit.node.serviceInstances?.edges ?? []).map((edge) => edge.node.environmentId),
  };
}

function hostFromConfig(config, serviceId) {
  const domains = config?.services?.[serviceId]?.networking?.serviceDomains ?? {};
  const [host] = Object.keys(domains);
  return host ?? null;
}

async function readProject() {
  return (await gql(PROJECT, { id: projectId })).project;
}

let project = await readProject();
const envId = environmentId(project);
if (!envId) {
  console.error(`no environment named ${ENVIRONMENT}`);
  process.exit(1);
}

let service = findService(project);
if (!service) {
  const created = await gql(CREATE, { input: { projectId, name: SERVICE } });
  console.log(`created railway ${ENVIRONMENT}/${SERVICE}`);
  for (let tries = 0; tries < 20; tries += 1) {
    project = await readProject();
    service = findService(project);
    if (service) break;
    await new Promise((done) => setTimeout(done, 1500));
  }
  if (!service) {
    console.error(`${SERVICE} was created but did not appear in the project`);
    process.exit(1);
  }
  void created;
}

if (!service.environmentIds.includes(envId)) {
  await gql(COMMIT, {
    environmentId: envId,
    patch: {
      services: {
        [service.id]: {
          build: { builder: "DOCKERFILE", dockerfilePath: "packages/agent-service/Dockerfile.graph" },
          deploy: { healthcheckPath: "/healthz", healthcheckTimeout: 30, restartPolicyType: "ON_FAILURE" },
        },
      },
    },
    message: `attach ${SERVICE} to ${ENVIRONMENT}`,
  });
  for (let tries = 0; tries < 20; tries += 1) {
    project = await readProject();
    service = findService(project);
    if (service?.environmentIds.includes(envId)) break;
    await new Promise((done) => setTimeout(done, 1500));
  }
}

await gql(COMMIT, {
  environmentId: envId,
  patch: {
    services: {
      [service.id]: {
        build: { builder: "DOCKERFILE", dockerfilePath: "packages/agent-service/Dockerfile.graph" },
        deploy: { healthcheckPath: "/healthz", healthcheckTimeout: 30, restartPolicyType: "ON_FAILURE" },
      },
    },
  },
  message: `pin ${SERVICE} dockerfile`,
});

let config = (await gql(CONFIG, { id: envId })).environment.config;
let host = hostFromConfig(config, service.id);
if (!host) {
  const created = await gql(DOMAIN, { input: { environmentId: envId, serviceId: service.id } });
  host = created.serviceDomainCreate?.domain ?? null;
}
if (!host) {
  for (let tries = 0; tries < 15; tries += 1) {
    config = (await gql(CONFIG, { id: envId })).environment.config;
    host = hostFromConfig(config, service.id);
    if (host) break;
    await new Promise((done) => setTimeout(done, 1500));
  }
}
if (!host) {
  console.error(`${SERVICE} has no public hostname`);
  process.exit(1);
}

console.log(`host=${host}`);

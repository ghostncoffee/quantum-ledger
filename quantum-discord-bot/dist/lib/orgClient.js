"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.setOpShip = exports.leaveOp = exports.joinOp = exports.saveOpPost = exports.cancelOp = exports.createOp = exports.fetchOps = exports.createToken = exports.fetchLinkedMember = exports.requestLink = exports.decideRequest = exports.setMemberStatus = exports.fetchRequests = exports.fetchMembers = exports.OrgServerError = void 0;
exports.fetchClanStats = fetchClanStats;
exports.fetchLeaderboard = fetchLeaderboard;
exports.fetchFleet = fetchFleet;
exports.fetchBlueprints = fetchBlueprints;
exports.pollPosts = pollPosts;
exports.confirmPosted = confirmPosted;
const config_1 = require("../config");
/** `reason` is the server's own explanation, set when the request itself was the problem. */
class OrgServerError extends Error {
    status;
    reason;
    constructor(status, path, reason) {
        super(`Org server responded with ${status} for ${path}${reason ? `: ${reason}` : ''}`);
        this.status = status;
        this.reason = reason;
    }
}
exports.OrgServerError = OrgServerError;
// The admin token also works when the org no longer accepts the shared one.
const get = (path) => request('GET', path, config_1.config.orgServerAdminToken ?? config_1.config.orgServerAuthToken);
const asAdmin = (method, path, body) => request(method, path, config_1.config.orgServerAdminToken, body);
async function request(method, path, token, body) {
    const res = await fetch(`${config_1.config.orgServerUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: body && JSON.stringify(body),
    });
    if (!res.ok) {
        const answer = (await res.json().catch(() => null));
        const isTheirs = [400, 409, 410].includes(res.status);
        throw new OrgServerError(res.status, path, (isTheirs && answer?.error) || null);
    }
    return res.json();
}
function fetchClanStats(period) {
    return get(`/api/stats/clan?period=${period}`);
}
function fetchLeaderboard(metric, period) {
    return get(`/api/leaderboard/${metric}?period=${period}&limit=10`);
}
function fetchFleet() {
    return get('/api/members/ships');
}
function fetchBlueprints() {
    return get('/api/blueprints');
}
async function pollPosts(channels) {
    return (await asAdmin('POST', '/api/discord/poll', { channels })).posts;
}
async function confirmPosted(ids) {
    await asAdmin('POST', '/api/discord/posted', { ids });
}
const fetchMembers = () => asAdmin('GET', '/api/members?status=all&limit=500');
exports.fetchMembers = fetchMembers;
const fetchRequests = () => asAdmin('GET', '/api/requests');
exports.fetchRequests = fetchRequests;
const setMemberStatus = (id, status) => asAdmin('PATCH', `/api/members/${id}/status`, { status });
exports.setMemberStatus = setMemberStatus;
/** Returns null if someone else already decided. */
const decideRequest = (kind, id, approve) => asAdmin('POST', `/api/requests/${kind}/${id}`, { approve }).catch(nullOn(409));
exports.decideRequest = decideRequest;
const requestLink = (discordId, discordName, username) => asAdmin('POST', '/api/discord/links', { discordId, discordName, username });
exports.requestLink = requestLink;
/** The member this Discord user is linked to, or null. */
const fetchLinkedMember = (discordId) => asAdmin('GET', `/api/discord/members/${discordId}`).catch(nullOn(404));
exports.fetchLinkedMember = fetchLinkedMember;
const createToken = (memberId) => asAdmin('POST', `/api/members/${memberId}/token`);
exports.createToken = createToken;
const fetchOps = () => get('/api/ops');
exports.fetchOps = fetchOps;
const createOp = (op) => asAdmin('POST', '/api/ops', op);
exports.createOp = createOp;
const cancelOp = (id) => asAdmin('POST', `/api/ops/${id}/cancel`);
exports.cancelOp = cancelOp;
const saveOpPost = (id, post) => asAdmin('PATCH', `/api/ops/${id}`, post);
exports.saveOpPost = saveOpPost;
const joinOp = (id, discordId, name, roleIndex) => asAdmin('PUT', `/api/ops/${id}/signups/${discordId}`, { name, roleIndex });
exports.joinOp = joinOp;
const leaveOp = (id, discordId) => asAdmin('DELETE', `/api/ops/${id}/signups/${discordId}`);
exports.leaveOp = leaveOp;
const setOpShip = (id, discordId, ship) => asAdmin('PUT', `/api/ops/${id}/signups/${discordId}/ship`, { ship });
exports.setOpShip = setOpShip;
function nullOn(status) {
    return (err) => {
        if (err instanceof OrgServerError && err.status === status)
            return null;
        throw err;
    };
}

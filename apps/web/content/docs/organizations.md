---
title: Organizations, networks and permissions
group: Concepts
order: 11
summary: Application roles, organizations and cross-organization networks.
---
## Organizations

An organization is a D1 record with members identified by Stellar addresses. Roles are strictly ordered:

| Role | Can |
|---|---|
| `reviewer` | Read obligations and proposals; submit approvals when addressed |
| `accountant` | Create snapshots, proposals, prepare authorization, share proposals |
| `treasury_approver` | Execute an approved proposal |
| `owner` | Manage members, invitations and networks |

Roles gate **application** operations only. They have **no on-chain authority**: settlement authority comes from each participant's own Soroban authorization (or a scoped delegation).

## Networks

A network lets several organizations see one another's obligations and review shared proposals. An owner creates a network and invites other organizations; invited owners join. Members of a network can read the network's obligations and shared proposals ("rooms") and submit approvals for their own organization.

> **Limitation:** Network access is currently organization-wide for members that hold an application role. A redesign that separates application members from financial entities is an open item; see [Known limitations](/docs/limitations).

## Authentication

There are no API keys. A client proves control of a Stellar key by signing a server challenge (SEP-53 message), receiving an httpOnly cookie session and a CSRF token. See [Authentication](/developers/authentication).

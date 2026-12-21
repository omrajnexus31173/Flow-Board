const store = require('../db/store');

const isOrgMember = (orgId, userId) => store.isMember(orgId, userId);
const isOrgAdmin = (orgId, userId) => store.isAdmin(orgId, userId);

async function createOrg(req, res) {
  try {
    const { orgName, description } = req.body;
    const cleanName = typeof orgName === 'string' ? orgName.trim() : '';
    const cleanDescription = typeof description === 'string' ? description.trim() : '';
    if (!cleanName || cleanName.length > 80) return res.status(400).json({ message: 'Organisation name is required (80 characters max)' });
    if (cleanDescription.length > 500) return res.status(400).json({ message: 'Description must be 500 characters or fewer' });

    // Repair an organization created by this user if its membership write failed previously.
    const existing = await store.findOrgByNameAndCreator(cleanName, req.user.id);
    if (existing) {
      await store.ensureAdminMember(existing._id, req.user.id);
      return res.status(200).json({ message: 'Existing organization restored', org: {
        _id: existing._id, orgName: existing.orgName, description: existing.description
      }});
    }

    const org = await store.createOrg({
      orgName: cleanName,
      description: cleanDescription,
      createdBy: req.user.id
    });

    try {
      await store.createMember({ orgId: org._id, userId: req.user.id, role: 'admin' });
    } catch (membershipError) {
      // Do not leave an invisible organization that blocks a user's retry.
      await store.deleteOrg(org._id).catch(() => {});
      throw membershipError;
    }

    return res.status(201).json({ message: 'Organization created', org: {
      _id: org._id,
      orgName: org.orgName,
      description: org.description
    }});
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'You already have an organization with this name' });
    console.error('Organization creation failed:', error.message);
    return res.status(500).json({ message: 'Unable to create organization' });
  }
}

// fetch all orgs from db
async function getAllOrgs(req, res) {
    try {
        // Restore memberships for organizations this user created before a prior partial failure.
        const ownedOrgIds = await store.listOwnedOrgIds(req.user.id);
        if (ownedOrgIds.length) {
            await Promise.all(ownedOrgIds.map((orgId) => store.ensureAdminMember(orgId, req.user.id)));
        }
        const orgIds = await store.listMembershipOrgIds(req.user.id);
        const orgs = await store.listOrgsByIds(orgIds);

        res.status(200).json({ orgs, message: 'all organisations fetched successfully' });
    } catch (error) {
        console.error('Error fetching organisations:', error.message);
        res.status(500).json({ message: 'error fetching organisations' });
    }
}

async function getDashboardSummary(req, res) {
    try {
        const orgIds = await store.listMembershipOrgIds(req.user.id);
        if (!orgIds.length) {
            return res.status(200).json({ summary: { organizations: 0, members: 0, open: 0, done: 0 } });
        }

        const [memberIds, boardIds] = await Promise.all([
            store.listMemberUserIds(orgIds),
            store.listBoardIdsByOrgs(orgIds),
        ]);
        const cardCounts = await store.cardStatusCounts(boardIds);

        const done = cardCounts.done || 0;
        const total = Object.values(cardCounts).reduce((sum, count) => sum + count, 0);

        return res.status(200).json({ summary: {
            organizations: orgIds.length,
            members: memberIds.length,
            open: total - done,
            done,
        } });
    } catch (error) {
        console.error('Dashboard summary error:', error.message);
        return res.status(500).json({ message: 'error fetching dashboard summary' });
    }
}

async function getOneOrg(req, res) {
    try {
        const { id } = req.params;
        if (!store.isUuid(id)) return res.status(404).json({ message: 'Organisation not found' });
        if (!await isOrgMember(id, req.user.id)) return res.status(403).json({ message: 'You are not a member of this organisation' });
        const org = await store.findOrgById(id);

        if (!org) {
            return res.status(404).json({ message: 'organisation not found' });
        }

        res.status(200).json({ org, message: 'organisation found' });
    } catch (error) {
        console.error('Error fetching organisation:', error.message);
        res.status(500).json({ message: 'error fetching organisation' });
    }
}

async function updateOrg(req, res) {
    try {
        const { id } = req.params;
        if (!store.isUuid(id)) return res.status(404).json({ message: 'Organisation not found' });
        if (!await isOrgAdmin(id, req.user.id)) return res.status(403).json({ message: 'Administrator access is required' });

        const { orgName, description } = req.body;
        const cleanName = typeof orgName === 'string' ? orgName.trim() : '';
        const cleanDescription = typeof description === 'string' ? description.trim() : '';
        if (!cleanName || cleanName.length > 80) return res.status(400).json({ message: 'Organisation name is required (80 characters max)' });
        if (cleanDescription.length > 500) return res.status(400).json({ message: 'Description must be 500 characters or fewer' });

        const org = await store.updateOrg(id, { orgName: cleanName, description: cleanDescription });
        if (!org) return res.status(404).json({ message: 'Organisation not found' });
        return res.status(200).json({ message: 'Organization updated', org });
    } catch (error) {
        if (error.code === 11000) return res.status(409).json({ message: 'You already have an organization with this name' });
        console.error('Organization update failed:', error.message);
        return res.status(500).json({ message: 'Unable to update organization' });
    }
}

async function deleteOrg(req, res) {
    try {
        const { id } = req.params;
        if (!store.isUuid(id)) return res.status(404).json({ message: 'Organisation not found' });
        if (!await isOrgAdmin(id, req.user.id)) return res.status(403).json({ message: 'Administrator access is required' });

        // Single DELETE statement: FK cascades atomically remove members,
        // boards, and the cards on those boards.
        await store.deleteOrg(id);
        return res.status(200).json({ message: 'Organization and its boards and cards were deleted' });
    } catch (error) {
        console.error('Organization deletion failed:', error.message);
        return res.status(500).json({ message: 'Unable to delete organization. No changes were saved.' });
    }
}

async function inviteUser(req, res) {
    try {
        const { orgId } = req.params;
        const { username } = req.body;
        if (!await isOrgAdmin(orgId, req.user.id)) return res.status(403).json({ message: 'Administrator access is required' });
        const cleanUsername = typeof username === 'string' ? username.trim() : '';
        if (!cleanUsername || cleanUsername.length > 30) return res.status(400).json({ message: 'A valid username is required' });

        const user = await store.findUserByUsername(cleanUsername);
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const org = await store.findOrgById(orgId);
        if (!org) {
            return res.status(404).json({ message: 'Organisation not found' });
        }

        const existingMember = await store.findMembership(orgId, user._id);
        if (existingMember) {
            return res.status(400).json({ message: 'User is already a member of this organisation' });
        }

        const orgMember = await store.createMember({
            orgId,
            userId: user._id,
            username: user.username,
            role: 'user'
        });

        res.status(201).json({
            message: 'User added to organisation successfully',
            member: {
                orgId: orgMember.orgId,
                userId: user._id,
                role: orgMember.role
            }
        });
    } catch (error) {
        console.error('Error inviting user:', error.message);
        if (error.code === 11000) return res.status(409).json({ message: 'User is already a member of this organisation' });
        res.status(500).json({ message: 'Unable to add user to organisation' });
    }
}

async function listOrgUser(req, res) {
    try {
        if (!await isOrgMember(req.params.id, req.user.id)) return res.status(403).json({ message: 'You are not a member of this organisation' });
        const members = await store.listMembers(req.params.id);

        res.status(200).json({ members, message: 'members fetched successfully' });
    } catch (error) {
        console.error('Error listing users:', error.message);
        res.status(500).json({ message: 'error in listing users try again later' });
    }
}

async function deleteOrgUser(req, res) {
    try {
        if (!await isOrgAdmin(req.params.id, req.user.id)) return res.status(403).json({ message: 'Administrator access is required' });
        if (!store.isUuid(req.params.userId)) return res.status(404).json({ message: 'Member not found' });
        const target = await store.findMembership(req.params.id, req.params.userId);
        if (!target) return res.status(404).json({ message: 'Member not found' });
        if (target.role === 'admin') {
            const admins = await store.countAdmins(req.params.id);
            if (admins <= 1) return res.status(409).json({ message: 'Promote another administrator before removing the last administrator' });
        }
        const removed = await store.removeMember(req.params.id, req.params.userId);
        if (!removed) {
            return res.status(404).json({ message: 'member not found' });
        }

        res.status(200).json({ message: 'user removed from organisation successfully' });
    } catch (error) {
        console.error('Error removing user from organisation:', error.message);
        res.status(500).json({ message: 'error removing user from organisation' });
    }
}

module.exports = { createOrg, getAllOrgs, getDashboardSummary, getOneOrg, updateOrg, deleteOrg, inviteUser, listOrgUser, deleteOrgUser };

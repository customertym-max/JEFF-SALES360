import fs from 'node:fs';
import path from 'node:path';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, serverTimestamp, setDoc, Timestamp, writeBatch } from 'firebase/firestore';
import { BusinessType } from '../src/types';
import { buildOnboardingPayloads } from '../src/utils/payloadBuilders';

async function main() {
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
  if (!emulatorHost) {
    console.error(
      'FIRESTORE_EMULATOR_HOST is not set. Run via: npm run replay:signup'
    );
    process.exit(1);
  }

  const [host, portStr] = emulatorHost.split(':');
  const testEnv = await initializeTestEnvironment({
    projectId: 'jeff-sales360-replay-signup',
    firestore: {
      host: host || '127.0.0.1',
      port: Number(portStr || 8080),
      rules: fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8'),
    },
  });

  const types: BusinessType[] = ['shop', 'supermarket', 'cyber', 'kinyozi'];
  let failures = 0;

  try {
    await testEnv.clearFirestore();

    for (let i = 0; i < types.length; i++) {
      const bType = types[i];
      const uid = `replay_${bType}_${i + 1}`;
      const email = `${bType}.owner${i + 1}@sales360.ke`;
      const phone = `071234567${i}`;
      const db = testEnv
        .authenticatedContext(uid, { email, email_verified: false })
        .firestore();

      // Simulate +3h device clock skew (EAT vs UTC) to verify clock-skew resilience
      const skewedNowMs = Date.now() + 3 * 60 * 60 * 1000;
      const nowTs = Timestamp.fromMillis(skewedNowMs);
      const trialEndsAt = Timestamp.fromMillis(skewedNowMs + 7 * 24 * 60 * 60 * 1000 - 120_000);

      const built = buildOnboardingPayloads({
        ownerUid: uid,
        ownerName: `Replay ${bType} Owner`,
        ownerEmail: email,
        ownerPhone: phone,
        businessName: `Replay ${bType.toUpperCase()} Biz`,
        businessType: bType,
        location: 'Nairobi, Kenya',
        kraPin: '',
        logoUrl: '',
        branchName: 'Main',
        nowTs,
        trialEndsAt,
        serverTs: serverTimestamp(),
      });

      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'businesses', built.businessId), built.businessDoc);
        batch.set(
          doc(db, 'businesses', built.businessId, 'subscription', 'current'),
          built.subscriptionDoc
        );
        batch.set(
          doc(db, 'businesses', built.businessId, 'members', uid),
          built.memberDoc
        );
        batch.set(
          doc(db, 'businesses', built.businessId, 'branches', built.branchId),
          built.branchDoc
        );
        batch.set(doc(db, 'phoneIndex', built.normalizedPhone), built.phoneIndexDoc);
        batch.set(doc(db, 'users', uid), built.userCreateDoc);
        await batch.commit();
        await setDoc(doc(db, 'businessActivity', built.businessId), {
          businessId: built.businessId,
          lastLoginAt: serverTimestamp(),
          lastActiveAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await setDoc(doc(db, 'businesses', built.businessId, 'auditLogs', `log_${bType}_1`), {
          id: `log_${bType}_1`,
          businessId: built.businessId,
          actorUid: uid,
          actorName: `Replay ${bType} Owner`,
          action: 'BUSINESS_CREATED',
          targetType: 'business',
          targetId: built.businessId,
          details: `Replay signup (${bType})`,
          createdAt: serverTimestamp(),
        });
        console.log(`[PASS] signup + activity + auditLogs (${bType}) -> businesses/${built.businessId}`);
      } catch (err) {
        failures++;
        console.error(`[FAIL] signup (${bType}) -> businesses/${built.businessId}:`, err);
      }
    }

    // Resume scenario: user profile already exists (missing createdAt & businessId = '')
    const resumeUid = 'replay_resume_supermarket';
    const resumeEmail = 'resume.supermarket@sales360.ke';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', resumeUid), {
        uid: resumeUid,
        email: resumeEmail,
        name: 'Resume User',
        phone: '+254799887766',
        businessId: '',
        activeBranchId: '',
        lastLoginAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
    });

    const resumeDb = testEnv
      .authenticatedContext(resumeUid, { email: resumeEmail, email_verified: false })
      .firestore();
    const nowTs = Timestamp.now();
    const trialEndsAt = Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000 - 120_000);
    const resumeBuilt = buildOnboardingPayloads({
      ownerUid: resumeUid,
      ownerName: 'Resume User',
      ownerEmail: resumeEmail,
      ownerPhone: '0799887766',
      businessName: 'LEVELS SUPERMARKET',
      businessType: 'supermarket',
      location: 'Kenya',
      kraPin: '',
      logoUrl: '',
      branchName: 'Main',
      nowTs,
      trialEndsAt,
      serverTs: serverTimestamp(),
    });

    try {
      const resumeBatch = writeBatch(resumeDb);
      resumeBatch.set(doc(resumeDb, 'businesses', resumeBuilt.businessId), resumeBuilt.businessDoc);
      resumeBatch.set(
        doc(resumeDb, 'businesses', resumeBuilt.businessId, 'subscription', 'current'),
        resumeBuilt.subscriptionDoc
      );
      resumeBatch.set(
        doc(resumeDb, 'businesses', resumeBuilt.businessId, 'members', resumeUid),
        resumeBuilt.memberDoc
      );
      resumeBatch.set(
        doc(resumeDb, 'businesses', resumeBuilt.businessId, 'branches', resumeBuilt.branchId),
        resumeBuilt.branchDoc
      );
      resumeBatch.set(
        doc(resumeDb, 'phoneIndex', resumeBuilt.normalizedPhone),
        resumeBuilt.phoneIndexDoc
      );
      resumeBatch.update(doc(resumeDb, 'users', resumeUid), {
        ...resumeBuilt.userUpdateDoc,
        createdAt: serverTimestamp(),
      });
      await resumeBatch.commit();
      console.log(`[PASS] resume onboarding (supermarket) -> businesses/${resumeBuilt.businessId}`);
    } catch (err) {
      failures++;
      console.error(`[FAIL] resume onboarding -> businesses/${resumeBuilt.businessId}:`, err);
    }
  } finally {
    await testEnv.cleanup();
  }

  if (failures > 0) {
    process.exit(1);
  }
}

void main();

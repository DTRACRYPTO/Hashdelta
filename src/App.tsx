import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BalancesView } from './components/BalancesView';
import { ContractsView } from './components/ContractsView';
import { DappsView } from './components/DappsView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FillOrderModal } from './components/FillOrderModal';
import { ListTokenView } from './components/ListTokenView';
import { PriceDeskView } from './components/PriceDeskView';
import { TopBar, type AppTab } from './components/TopBar';
import { TradeTerminal } from './components/TradeTerminal';
import { WalletConnectModal } from './components/WalletConnectModal';
import {
  buildPublicBaselineOrders,
  buildPublicBaselineTrades,
  PUBLIC_BASELINE_TOKENS,
} from './data/publicMarkets';
import {
  cancelLimitOrder,
  claimMakerSettlements,
  ensureUserWallet,
  executeAutoTradeCycle,
  fillLimitOrder,
  placeLimitOrder,
  publishPriceDesk,
  saveAutoTradeStrategy,
  seedStarterHederaMarkets,
  selfListToken,
  unlockPremiumViaEscrow,
  updateWalletAccountAndBalances,
} from './lib/dexService';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutAccount,
} from './lib/firebase';
import { deriveDefaultHederaAccountId } from './lib/hederaMirror';
import {
  loadSavedWalletSession,
  saveWalletSession,
  type ConnectedHederaWallet,
} from './lib/hederaWallets';
import type {
  AutoTradeStrategy,
  CurveMode,
  DexWallet,
  ExecutedTrade,
  HederaNetwork,
  HederaToken,
  LimitOrder,
  PremiumPass,
} from './types/dex';

function AppShell() {
  const [activeTab, setActiveTab] = useState<AppTab>('trade');
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [firestoreTokens, setFirestoreTokens] = useState<HederaToken[]>([]);
  const [firestoreOrders, setFirestoreOrders] = useState<LimitOrder[]>([]);
  const [firestoreTrades, setFirestoreTrades] = useState<ExecutedTrade[]>([]);
  const [loadedTokensOnce, setLoadedTokensOnce] = useState(false);
  const [wallet, setWallet] = useState<DexWallet | null>(null);
  const [premiumPass, setPremiumPass] = useState<PremiumPass | null>(null);
  const [autoStrategies, setAutoStrategies] = useState<AutoTradeStrategy[]>([]);

  const [connectedWallet, setConnectedWallet] = useState<ConnectedHederaWallet | null>(() =>
    loadSavedWalletSession()
  );
  const [connectModalOpen, setConnectModalOpen] = useState(false);

  const [selectedTokenDocId, setSelectedTokenDocId] = useState<string>('');
  const [orderToFill, setOrderToFill] = useState<LimitOrder | null>(null);
  const [prefillListTokenId, setPrefillListTokenId] = useState<string | null>(null);
  const claimingRef = useRef(false);

  // 1. Auth readiness subscription
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // 2. Public market streams (tokens, active orders, executed trades)
  useEffect(() => {
    const tokensQ = query(
      collection(db, 'tokens'),
      where('isListed', '==', true),
      limit(100)
    );
    const unsubTokens = onSnapshot(
      tokensQ,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<HederaToken, 'id'>) }))
          .sort((a, b) => a.symbol.localeCompare(b.symbol));
        setFirestoreTokens(list);
        setLoadedTokensOnce(true);
      },
      (err) => {
        setLoadedTokensOnce(true);
        handleFirestoreError(err, OperationType.LIST, 'tokens');
      }
    );

    const ordersQ = query(
      collection(db, 'orders'),
      where('status', 'in', ['open', 'partial']),
      limit(150)
    );
    const unsubOrders = onSnapshot(
      ordersQ,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<LimitOrder, 'id'>),
        }));
        setFirestoreOrders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders')
    );

    const tradesQ = query(
      collection(db, 'trades'),
      where('amount', '>', 0),
      limit(100)
    );
    const unsubTrades = onSnapshot(
      tradesQ,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ExecutedTrade, 'id'>),
        }));
        setFirestoreTrades(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'trades')
    );

    return () => {
      unsubTokens();
      unsubOrders();
      unsubTrades();
    };
  }, []);

  // Merge live Firestore data with public baseline market view when Firestore is unseeded
  const isPublicPreview = loadedTokensOnce && firestoreTokens.length === 0;
  const tokens = useMemo(
    () => (firestoreTokens.length > 0 ? firestoreTokens : PUBLIC_BASELINE_TOKENS),
    [firestoreTokens]
  );

  const orders = useMemo(() => {
    if (firestoreOrders.length > 0) return firestoreOrders;
    if (firestoreTokens.length === 0) return buildPublicBaselineOrders(PUBLIC_BASELINE_TOKENS);
    return firestoreOrders;
  }, [firestoreOrders, firestoreTokens.length]);

  const trades = useMemo(() => {
    if (firestoreTrades.length > 0) return firestoreTrades;
    if (firestoreTokens.length === 0) return buildPublicBaselineTrades(PUBLIC_BASELINE_TOKENS);
    return firestoreTrades;
  }, [firestoreTrades, firestoreTokens.length]);

  // 3. Keep a valid selectedTokenDocId whenever tokens load
  useEffect(() => {
    if (tokens.length === 0) return;
    if (!selectedTokenDocId || !tokens.some((t) => t.id === selectedTokenDocId)) {
      setSelectedTokenDocId(tokens[0].id);
    }
  }, [tokens, selectedTokenDocId]);

  // 4. Owner-isolated wallet & premiumPass subscription
  useEffect(() => {
    if (!authReady || !user) {
      setWallet(null);
      setPremiumPass(null);
      setAutoStrategies([]);
      return;
    }
    let active = true;
    void ensureUserWallet(user.uid).catch((err) => {
      console.error('Failed to ensure wallet:', err);
    });

    const walletRef = doc(db, 'wallets', user.uid);
    const unsubWallet = onSnapshot(
      walletRef,
      (snap) => {
        if (!active) return;
        if (snap.exists()) {
          setWallet({ id: snap.id, ...(snap.data() as Omit<DexWallet, 'id'>) });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `wallets/${user.uid}`)
    );

    const passRef = doc(db, 'premiumPasses', user.uid);
    const unsubPass = onSnapshot(
      passRef,
      (snap) => {
        if (!active) return;
        if (snap.exists()) {
          setPremiumPass({ id: snap.id, ...(snap.data() as Omit<PremiumPass, 'id'>) });
        } else {
          setPremiumPass(null);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `premiumPasses/${user.uid}`)
    );

    const autoQ = query(
      collection(db, 'autoTradeStrategies'),
      where('ownerId', '==', user.uid),
      limit(25)
    );
    const unsubAuto = onSnapshot(
      autoQ,
      (snap) => {
        if (!active) return;
        setAutoStrategies(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AutoTradeStrategy, 'id'>),
          }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'autoTradeStrategies')
    );

    return () => {
      active = false;
      unsubWallet();
      unsubPass();
      unsubAuto();
    };
  }, [authReady, user?.uid]);

  // 5. Auto-claim maker trade proceeds for the signed-in user
  useEffect(() => {
    if (!user || !wallet || claimingRef.current) return;
    const hasUnclaimed = firestoreTrades.some(
      (t) => t.makerUid === user.uid && !t.makerClaimed
    );
    if (!hasUnclaimed) return;

    claimingRef.current = true;
    void claimMakerSettlements(user.uid, firestoreTrades)
      .catch((err) => {
        console.error('Settlement claim warning:', err);
      })
      .finally(() => {
        claimingRef.current = false;
      });
  }, [user?.uid, wallet?.id, firestoreTrades]);

  const selectedToken = useMemo(
    () => tokens.find((t) => t.id === selectedTokenDocId) ?? tokens[0] ?? null,
    [tokens, selectedTokenDocId]
  );

  const accountId = useMemo(() => {
    if (connectedWallet?.accountId) return connectedWallet.accountId;
    if (wallet?.hederaAccountId) return wallet.hederaAccountId;
    if (user) return deriveDefaultHederaAccountId(user.uid);
    return '0.0.0';
  }, [connectedWallet?.accountId, wallet?.hederaAccountId, user]);

  const handleWalletConnected = async (nextWallet: ConnectedHederaWallet) => {
    setConnectedWallet(nextWallet);
    if (user) {
      try {
        await updateWalletAccountAndBalances({
          uid: user.uid,
          hederaAccountId: nextWallet.accountId,
        });
      } catch {
        // Ignore if wallet doc is still initializing
      }
    }
  };

  const handleDisconnectWallet = () => {
    saveWalletSession(null);
    setConnectedWallet(null);
  };

  const handleSignInGoogle = async () => {
    await signInWithGoogle();
  };

  const handleSignOutGoogle = async () => {
    await signOutAccount();
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0F17] text-slate-100">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        user={user}
        connectedWallet={connectedWallet}
        accountId={accountId}
        onOpenConnect={() => setConnectModalOpen(true)}
      />

      <main className="flex-1">
        {activeTab === 'trade' && (
          <TradeTerminal
            tokens={tokens}
            selectedToken={selectedToken}
            onSelectTokenId={setSelectedTokenDocId}
            orders={orders}
            trades={trades}
            wallet={wallet}
            connectedWallet={connectedWallet}
            currentUid={user?.uid ?? null}
            isPublicPreview={isPublicPreview}
            onOpenConnect={() => setConnectModalOpen(true)}
            onPlaceOrder={async (params) => {
              await placeLimitOrder({
                ...params,
                makerAccountId: accountId,
              });
            }}
            onCancelOrder={cancelLimitOrder}
            onSelectOrderToFill={setOrderToFill}
            onQuickEscrowMove={async (params) => {
              if (!user) return;
              await updateWalletAccountAndBalances({
                uid: user.uid,
                hederaAccountId: accountId,
                ...params,
              });
            }}
            onSeedStarterMarkets={async () => {
              await seedStarterHederaMarkets(accountId);
            }}
            premiumPass={premiumPass}
            onUnlockPremiumViaEscrow={async () => {
              await unlockPremiumViaEscrow(accountId);
            }}
            autoStrategies={autoStrategies}
            onSaveAutoStrategy={async (params) =>
              saveAutoTradeStrategy({
                ...params,
                accountId,
              })
            }
            onExecuteAutoCycle={async (params) =>
              executeAutoTradeCycle({
                ...params,
                accountId,
              })
            }
            onNavigate={(tab) => setActiveTab(tab)}
          />
        )}

        {activeTab === 'price-desk' && (
          <PriceDeskView
            tokens={tokens}
            selectedToken={selectedToken}
            onSelectTokenId={setSelectedTokenDocId}
            wallet={wallet}
            currentUid={user?.uid ?? null}
            onSignIn={async () => setConnectModalOpen(true)}
            onPublishPriceDesk={async (params: {
              token: HederaToken;
              anchorPriceHbar: number;
              hbarUsdRate: number;
              spreadPct: number;
              levels: number;
              stepPct: number;
              baseOrderSize: number;
              curveMode: CurveMode;
              publishBidLadder: boolean;
              publishAskLadder: boolean;
            }) => {
              if (isPublicPreview) {
                await seedStarterHederaMarkets(accountId);
              }
              return publishPriceDesk({
                ...params,
                accountId,
              });
            }}
            onNavigate={(tab) => setActiveTab(tab)}
          />
        )}

        {activeTab === 'list-token' && (
          <ListTokenView
            tokens={tokens}
            currentUid={user?.uid ?? null}
            prefillTokenId={prefillListTokenId}
            onClearPrefill={() => setPrefillListTokenId(null)}
            onSignIn={async () => setConnectModalOpen(true)}
            onSelfListToken={async (params: {
              hederaTokenId: string;
              symbol: string;
              name: string;
              decimals: number;
              totalSupply: string;
              treasuryAccountId: string;
              referencePriceHbar: number;
              network: HederaNetwork;
              description: string;
            }) =>
              selfListToken({
                ...params,
                accountId,
              })
            }
            onSelectAndTrade={(docId) => {
              setSelectedTokenDocId(docId);
              setActiveTab('trade');
            }}
            onSelectAndPrice={(docId) => {
              setSelectedTokenDocId(docId);
              setActiveTab('price-desk');
            }}
          />
        )}

        {activeTab === 'balances' && (
          <BalancesView
            tokens={tokens}
            wallet={wallet}
            orders={orders}
            trades={trades}
            currentUid={user?.uid ?? null}
            onSignIn={async () => setConnectModalOpen(true)}
            onUpdateWallet={async (params) => {
              if (!user) return;
              await updateWalletAccountAndBalances({
                uid: user.uid,
                ...params,
              });
            }}
            onClaimMakerTrades={async () => {
              if (!user) return 0;
              return claimMakerSettlements(user.uid, firestoreTrades);
            }}
          />
        )}

        {activeTab === 'contracts' && (
          <ContractsView
            selectedToken={selectedToken}
            accountId={accountId}
          />
        )}

        {activeTab === 'dapps' && (
          <DappsView
            tokens={tokens}
            onTradeTokenDoc={(docId) => {
              setSelectedTokenDocId(docId);
              setActiveTab('trade');
            }}
            onListTokenId={(hederaTokenId) => {
              setPrefillListTokenId(hederaTokenId);
              setActiveTab('list-token');
            }}
          />
        )}
      </main>

      <WalletConnectModal
        isOpen={connectModalOpen}
        onClose={() => setConnectModalOpen(false)}
        user={user}
        connectedWallet={connectedWallet}
        onWalletConnected={(w) => void handleWalletConnected(w)}
        onDisconnectWallet={handleDisconnectWallet}
        onSignInGoogle={handleSignInGoogle}
        onSignOutGoogle={handleSignOutGoogle}
      />

      {orderToFill && (
        <FillOrderModal
          order={orderToFill}
          wallet={wallet}
          isSignedIn={Boolean(user)}
          onOpenConnect={() => setConnectModalOpen(true)}
          onSeedLiveMarkets={async () => {
            await seedStarterHederaMarkets(accountId);
          }}
          onConfirmFill={async (ord, amt) => {
            await fillLimitOrder({
              order: ord,
              fillAmount: amt,
              takerAccountId: accountId,
            });
          }}
          onClose={() => setOrderToFill(null)}
        />
      )}

      <footer className="border-t border-slate-800/80 py-3 px-4 sm:px-6 text-xs text-slate-500">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-4">
          <span>
            &copy; {new Date().getFullYear()} Safeth Ministries. All rights reserved. · HashDelta Hedera Peer-to-Peer Order Book
          </span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setActiveTab('balances')}
              className="hover:text-slate-300 transition-colors cursor-pointer"
            >
              Escrow Balances
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('contracts')}
              className="hover:text-slate-300 transition-colors cursor-pointer"
            >
              Smart Contracts &amp; Encryption
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}

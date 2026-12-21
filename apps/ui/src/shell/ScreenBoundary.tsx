import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { t } from '../i18n';

interface Props {
  /** Changes when the user goes somewhere else: the boundary then tries again. */
  resetKey: string;
  children: ReactNode;
}

interface State {
  failed: boolean;
  /** The `resetKey` this state belongs to. */
  key: string;
}

/**
 * Catches a screen that throws while rendering, so that one broken screen
 * does not take the sidebar, the top bar and every other screen down with
 * it. Shows a quiet message with a way to try again; going elsewhere clears it.
 */
export class ScreenBoundary extends Component<Props, State> {
  override state: State = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): State | null {
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null;
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <EmptyState
        icon="warning"
        title={t('state.crashed')}
        action={
          <Button variant="primary" onClick={() => this.setState({ failed: false })}>
            {t('action.reload')}
          </Button>
        }
      />
    );
  }
}

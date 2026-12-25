// The GraphQL the backend asks of GitHub: one question per view.
const WHO = 'author{__typename login avatarUrl}';
const ACTOR = 'actor{__typename login avatarUrl}';

const PR = `query($owner:String!,$name:String!,$n:Int!){
  viewer{login}
  repository(owner:$owner,name:$name){
    nameWithOwner viewerPermission
    pullRequest(number:$n){
      id number url title state isDraft merged mergedAt closed createdAt updatedAt
      ${WHO}
      baseRefName headRefName headRefOid baseRefOid isCrossRepository headRepositoryOwner{login}
      additions deletions changedFiles mergeable reviewDecision viewerDidAuthor
      bodyHTML
      labels(first:20){nodes{name color}}
      commits(last:1){nodes{commit{oid statusCheckRollup{state contexts(first:100){nodes{__typename
        ... on CheckRun{databaseId name title status conclusion detailsUrl startedAt completedAt checkSuite{app{slug name} workflowRun{workflow{name}}}}
        ... on StatusContext{context state targetUrl description createdAt}
      }}}}}}
      files(first:100){totalCount nodes{path additions deletions changeType}}
      latestReviews(first:30){nodes{${WHO} state submittedAt}}
      reviewRequests(first:30){nodes{requestedReviewer{__typename ... on User{login} ... on Team{name} ... on Bot{login} ... on Mannequin{login}}}}
      reviewThreads(first:100){nodes{id isResolved isOutdated path line originalLine startLine originalStartLine diffSide viewerCanResolve viewerCanUnresolve viewerCanReply resolvedBy{login}
        comments(first:50){nodes{id databaseId ${WHO} bodyHTML body createdAt url diffHunk pullRequestReview{id} originalCommit{abbreviatedOid}}}}}
      timelineItems(last:200,itemTypes:[ISSUE_COMMENT,PULL_REQUEST_REVIEW,PULL_REQUEST_COMMIT,MERGED_EVENT,CLOSED_EVENT,REOPENED_EVENT,READY_FOR_REVIEW_EVENT,HEAD_REF_FORCE_PUSHED_EVENT,REVIEW_REQUESTED_EVENT]){nodes{__typename
        ... on IssueComment{id databaseId ${WHO} bodyHTML createdAt url}
        ... on PullRequestReview{id databaseId ${WHO} state bodyHTML submittedAt createdAt url comments{totalCount}}
        ... on PullRequestCommit{commit{oid abbreviatedOid messageHeadline committedDate author{name user{login avatarUrl}} statusCheckRollup{state}}}
        ... on MergedEvent{${ACTOR} createdAt mergeRefName}
        ... on ClosedEvent{${ACTOR} createdAt}
        ... on ReopenedEvent{${ACTOR} createdAt}
        ... on ReadyForReviewEvent{${ACTOR} createdAt}
        ... on HeadRefForcePushedEvent{${ACTOR} createdAt}
        ... on ReviewRequestedEvent{${ACTOR} createdAt requestedReviewer{__typename ... on User{login} ... on Team{name} ... on Bot{login} ... on Mannequin{login}}}
      }}
    }
  }
}`;

const ISSUE = `query($owner:String!,$name:String!,$n:Int!){
  viewer{login}
  repository(owner:$owner,name:$name){
    nameWithOwner
    issueOrPullRequest(number:$n){__typename
      ... on PullRequest{number}
      ... on Issue{id number url title state stateReason createdAt updatedAt closedAt
        ${WHO}
        bodyHTML
        labels(first:30){nodes{name color description}}
        assignees(first:10){nodes{login avatarUrl}}
        milestone{title}
        comments(first:100){totalCount nodes{id databaseId ${WHO} bodyHTML createdAt url}}
        closedByPullRequestsReferences(first:5,includeClosedPrs:true){nodes{number title url state isDraft repository{nameWithOwner}}}
        timelineItems(last:150,itemTypes:[ISSUE_COMMENT,CROSS_REFERENCED_EVENT,CLOSED_EVENT,REOPENED_EVENT]){nodes{__typename
          ... on IssueComment{id databaseId ${WHO} bodyHTML createdAt url}
          ... on CrossReferencedEvent{${ACTOR} createdAt willCloseTarget source{__typename ... on PullRequest{number title url state isDraft repository{nameWithOwner}} ... on Issue{number title url state repository{nameWithOwner}}}}
          ... on ClosedEvent{${ACTOR} createdAt}
          ... on ReopenedEvent{${ACTOR} createdAt}
        }}
      }
    }
  }
}`;

// One list of open pull requests. Each list is its own call: three searches in one query, each with the state
// of its last commit's checks, run past GitHub's ten seconds on a busy account. A page at a time: `after` is the
// cursor the page before ended on, and issueCount how many there are in all. The labels ride along: in a list
// across repositories they say what kind of pull request each one is (which bot opened it, what it touches).
const SEARCH = `query($q:String!,$first:Int!,$after:String){
  search(query:$q,type:ISSUE,first:$first,after:$after){issueCount pageInfo{hasNextPage endCursor} nodes{... on PullRequest{number title url isDraft state updatedAt additions deletions reviewDecision
    ${WHO} repository{nameWithOwner} comments{totalCount} labels(first:10){nodes{name color}}
    commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}
}`;

// A review thread, settled or opened again.
const RESOLVE = 'mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{id isResolved}}}';
const UNRESOLVE = 'mutation($id:ID!){unresolveReviewThread(input:{threadId:$id}){thread{id isResolved}}}';

module.exports = { PR, ISSUE, SEARCH, RESOLVE, UNRESOLVE };

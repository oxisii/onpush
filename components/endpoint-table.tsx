"use client"

import { Button } from "@/components/ui/button"
import { SearchInput } from "@/components/search-input"
import { ChannelBadges } from "@/components/channel-badges"
import { 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "@/components/ui/table"
import { TablePanel } from "@/components/shell/table-panel"
import { PageToolbar } from "@/components/shell/page-toolbar"
import { RowTitle } from "@/components/shell/row-title"
import { 
  DropdownMenu, 
  DropdownMenuContent, 
  DropdownMenuItem, 
  DropdownMenuTrigger 
} from "@/components/ui/dropdown-menu"
import { MoreHorizontal, Loader2, Trash, Pencil, Zap, KeyRound, Link2, Pause, Play } from "lucide-react"
import { useState } from "react"
import { EndpointDialog } from "@/components/endpoint-dialog"
import { EndpointWithChannels } from "@/lib/db/schema/endpoints"
import { pauseToggleLabel } from "@/lib/pause-toggle"
import { useToast } from "@/components/ui/use-toast"
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog"
import { matchesKeywords } from "@/lib/utils"
import { STATUS_LABELS, STATUS_COLORS } from "@/lib/constants/endpoints"
import { Channel } from "@/lib/channels"
import { useRouter } from "next/navigation"
import { deleteEndpoint, getEndpoints, testEndpoint } from "@/lib/services/endpoints"
import { EmptyScreen } from "@/components/shell/empty-screen"

interface EndpointTableProps {
  initialEndpoints: EndpointWithChannels[]
  channels: Channel[]
}

export function EndpointTable({ 
  initialEndpoints,
  channels,
}: EndpointTableProps) {
  const [searchQuery, setSearchQuery] = useState("")
  const [endpoints, setEndpoints] = useState<EndpointWithChannels[]>(initialEndpoints)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [endpointToDelete, setEndpointToDelete] = useState<EndpointWithChannels | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [isTesting, setIsTesting] = useState<string | null>(null)
  const { toast } = useToast()
  const router = useRouter()

  const loadEndpoints = async () => {
    try {
      const data = await getEndpoints() as EndpointWithChannels[]
      setEndpoints(data)
      router.refresh()
    } catch (error) {
      console.error('加载接口失败:', error)
      toast({
        variant: "destructive",
        description: error instanceof Error ? error.message : "加载推送接口失败"
      })
    }
  }

  const filteredEndpoints =
    endpoints?.filter((endpoint) =>
      matchesKeywords(searchQuery, [endpoint.id, endpoint.name, ...endpoint.channels.map((c) => c.name)]),
    ) ?? []

  const handleDelete = async () => {
    if (!endpointToDelete) return
    
    try {
      setIsDeleting(true)
      await deleteEndpoint(endpointToDelete.id)
      await loadEndpoints()
      toast({ description: "推送接口已删除" })
      setDeleteDialogOpen(false)
    } catch (error) {
      console.error('Error deleting endpoint:', error)
      toast({ 
        variant: "destructive",
        description: "未删除，请稍后重试"
      })
    } finally {
      setIsDeleting(false)
    }
  }

  async function handleToggle(endpoint: EndpointWithChannels) {
    try {
      await fetch(`/api/endpoints/${endpoint.id}/toggle`, { method: "POST" })
      await loadEndpoints()
      toast({
        description: endpoint.status === "active" ? "已暂停，接口不再接收推送" : "已恢复",
      })
    } catch (error) {
      console.error('Toggle endpoint error:', error)
      toast({
        variant: "destructive",
        description: "操作失败，请重试",
      })
    }
  }

  async function handleTest(endpoint: EndpointWithChannels) {
    setIsTesting(endpoint.id)
    try {
      await testEndpoint(
        endpoint.id,
        endpoint.rule,
      )
      toast({
        title: "测试成功",
        description: "消息已成功推送",
      })
    } catch (error) {
      console.error('Test endpoint error:', error)
      toast({
        title: "测试失败",
        description: error instanceof Error ? error.message : "请检查配置是否正确",
        variant: "destructive",
      })
    } finally {
      setIsTesting(null)
    }
  }

  const getStatusBadgeClass = (status: EndpointWithChannels["status"]) => {
    return STATUS_COLORS[status]
  }

  async function handleCopyLink(endpoint: EndpointWithChannels) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/api/push/${endpoint.id}`)
      toast({ description: "链接已复制" })
    } catch (error) {
      console.error('Copy endpoint link error:', error)
      toast({
        variant: "destructive",
        description: "复制失败，请手动复制",
      })
    }
  }

  return (
    <div className="space-y-4">
      <PageToolbar
        start={
          <SearchInput
            placeholder="搜索推送接口..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        }
        actions={<EndpointDialog channels={channels} onSuccess={loadEndpoints} />}
      />

      {filteredEndpoints.length === 0 && !searchQuery ? (
        <EmptyScreen
          icon={<KeyRound className="h-5 w-5" />}
          headline="还没有推送接口"
          description="先创建推送接口，配好渠道与模板即可发请求"
        />
      ) : (
      <TablePanel minWidthClass="lg:min-w-[42rem]" tableClassName="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="w-auto sm:w-[12rem] lg:w-[15rem]">名称</TableHead>
              <TableHead className="hidden sm:table-cell">通知渠道</TableHead>
              <TableHead className="hidden w-[88px] sm:table-cell">状态</TableHead>
              <TableHead className="w-[56px] sm:w-[80px]">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredEndpoints.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="h-24 text-center text-muted-foreground">
                  未找到匹配的推送接口
                </TableCell>
              </TableRow>
            ) : (
              filteredEndpoints.map((endpoint) => (
                <TableRow key={endpoint.id}>
                  <TableCell>
                    <RowTitle
                      name={endpoint.name}
                      nameClassName="font-medium"
                      badge={
                        <span className={`${getStatusBadgeClass(endpoint.status)} sm:hidden`}>
                          {STATUS_LABELS[endpoint.status]}
                        </span>
                      }
                    />
                    <ChannelBadges
                      channels={endpoint.channels}
                      className="mt-1 w-full max-w-[220px] sm:hidden"
                    />
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <ChannelBadges channels={endpoint.channels} />
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <span className={getStatusBadgeClass(endpoint.status)}>
                      {STATUS_LABELS[endpoint.status]}
                    </span>
                  </TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm" className="h-9 w-9 p-0 sm:h-8 sm:w-8">
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => handleToggle(endpoint)}>
                          {endpoint.status === "active" ? (
                            <Pause className="h-4 w-4 mr-2" />
                          ) : (
                            <Play className="h-4 w-4 mr-2" />
                          )}
                          {pauseToggleLabel(endpoint.status !== "active")}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleCopyLink(endpoint)}>
                          <Link2 className="h-4 w-4 mr-2" />
                          复制链接
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => handleTest(endpoint)}
                          disabled={isTesting === endpoint.id || endpoint.status !== 'active'}
                        >
                          {isTesting === endpoint.id ? (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                          ) : (
                            <Zap className="mr-2 h-4 w-4" />
                          )}
                          测试
                        </DropdownMenuItem>
                        <EndpointDialog 
                          mode="edit"
                          endpoint={endpoint}
                          channels={channels}
                          onSuccess={loadEndpoints}
                          icon={<Pencil className="h-4 w-4 mr-2" />}
                        />
                        <DropdownMenuItem 
                          className="text-kumo-text-danger"
                          onClick={() => {
                            setEndpointToDelete(endpoint)
                            setDeleteDialogOpen(true)
                          }}
                        >
                          <Trash className="h-4 w-4 mr-2" />
                          删除
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
      </TablePanel>
      )}

      <ConfirmDeleteDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        description={`删除推送接口「${endpointToDelete?.name}」？使用它的请求将无法再推送，无法恢复`}
        pending={isDeleting}
        onConfirm={handleDelete}
      />
    </div>
  )
}
